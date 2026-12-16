import type { IceServer } from "../shared/ice.ts";
import type { ParticipantId, SignalData } from "../shared/protocol.ts";

type Peer = {
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  senders: RTCRtpSender[];
  stream: MediaStream;
};

export type MeshHandlers = {
  sendSignal: (to: ParticipantId, data: SignalData) => void;
  onRemoteStream: (peer: ParticipantId, stream: MediaStream) => void;
};

/**
 * Full mesh of peer connections using the perfect negotiation pattern, so either side can
 * add or drop tracks at any time. The peer with the larger id yields on offer collisions.
 */
export class Mesh {
  private readonly peers = new Map<ParticipantId, Peer>();
  private local: MediaStream | null = null;

  constructor(
    private readonly selfId: ParticipantId,
    private readonly iceServers: IceServer[],
    private readonly handlers: MeshHandlers,
  ) {}

  sync(present: ParticipantId[]): void {
    const wanted = new Set(present.filter((id) => id !== this.selfId));
    for (const id of wanted) this.ensure(id);
    for (const id of [...this.peers.keys()]) {
      if (!wanted.has(id)) this.drop(id);
    }
  }

  setLocalStream(stream: MediaStream | null): void {
    this.local = stream;
    for (const peer of this.peers.values()) this.attachLocal(peer);
  }

  async handleSignal(from: ParticipantId, data: SignalData): Promise<void> {
    const peer = this.ensure(from);
    const { pc } = peer;

    if (data.kind === "candidate") {
      try {
        await pc.addIceCandidate({
          candidate: data.candidate,
          sdpMid: data.sdpMid,
          sdpMLineIndex: data.sdpMLineIndex,
        });
      } catch (error) {
        if (!peer.ignoreOffer) throw error;
      }
      return;
    }

    const collision = data.sdpType === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
    peer.ignoreOffer = !peer.polite && collision;
    if (peer.ignoreOffer) return;

    await pc.setRemoteDescription({ type: data.sdpType, sdp: data.sdp });
    if (data.sdpType === "offer") {
      await pc.setLocalDescription();
      this.sendDescription(from, pc);
    }
  }

  closeAll(): void {
    for (const id of [...this.peers.keys()]) this.drop(id);
  }

  private ensure(id: ParticipantId): Peer {
    const existing = this.peers.get(id);
    if (existing) return existing;

    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const peer: Peer = {
      pc,
      polite: this.selfId > id,
      makingOffer: false,
      ignoreOffer: false,
      senders: [],
      stream: new MediaStream(),
    };
    this.peers.set(id, peer);

    pc.onicecandidate = ({ candidate }) => {
      if (!candidate) return;
      this.handlers.sendSignal(id, {
        kind: "candidate",
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
      });
    };
    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        this.sendDescription(id, pc);
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.ontrack = ({ track }) => {
      for (const old of peer.stream.getTracks()) {
        if (old.kind === track.kind && old !== track) peer.stream.removeTrack(old);
      }
      peer.stream.addTrack(track);
      this.handlers.onRemoteStream(id, peer.stream);
    };

    this.attachLocal(peer);
    return peer;
  }

  private attachLocal(peer: Peer): void {
    for (const sender of peer.senders) peer.pc.removeTrack(sender);
    peer.senders = this.local
      ? this.local.getTracks().map((track) => peer.pc.addTrack(track, this.local!))
      : [];
  }

  private sendDescription(to: ParticipantId, pc: RTCPeerConnection): void {
    const description = pc.localDescription;
    if (!description || (description.type !== "offer" && description.type !== "answer")) return;
    this.handlers.sendSignal(to, { kind: "description", sdpType: description.type, sdp: description.sdp });
  }

  private drop(id: ParticipantId): void {
    this.peers.get(id)?.pc.close();
    this.peers.delete(id);
  }
}
