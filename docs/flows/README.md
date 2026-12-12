# MVP user flows

Three flowcharts, one per role: the joiner (audience member), the host (creator) and the mod. They started from the founder's sketches and add the decision points a real build has to handle.

## How to read them

- Rounded boxes are steps, diamonds are decisions, and stadium shapes are where a flow starts or ends.
- Solid boxes are in the MVP today: a host starts a session and joiners join by link to work alongside them ([#7](https://github.com/hanoah/cuppa/issues/7)).
- There is no focus timer.
- Only the host has audio. Joiners and mods never have a microphone, so there is nothing to mute.
- A banned joiner never sees a Join button. For the MVP a ban covers every creator; per-creator bans can come later.
- Dashed grey boxes come from the sketches but are post-MVP. Each one names its issue.
- Dashed yellow boxes are ideas with no issue yet, or that still need defining.
- White-label customization (font, colour palette and custom special effects) is tracked in [#88](https://github.com/hanoah/cuppa/issues/88) and [#89](https://github.com/hanoah/cuppa/issues/89).

```mermaid
flowchart LR
  a([Start or end]) --> b(MVP step) --> c{Decision?}
  c --> d(Post-MVP step, issue #):::post
  c --> e(No issue yet):::tbd
  classDef post fill:#f2f2f2,stroke:#999,stroke-dasharray:5 5,color:#555
  classDef tbd fill:#fff7d6,stroke:#c9a400,stroke-dasharray:5 5,color:#5c4b00
```

## 1. Joiner (audience member)

```mermaid
flowchart TD
  start([Gets a creator's link]) --> clickLink(Clicks link)
  clickLink --> hasAcct{Has an account?}
  hasAcct -- No --> guestQ{Sign up or continue as guest?}
  guestQ -- Sign up --> signup(Creates an account)
  guestQ -- Guest --> guest(Joins as a guest: no own camera, no spotlight #87):::post
  hasAcct -- Yes --> signedIn{Signed in?}
  signedIn -- No --> signin(Signs in)
  signedIn -- Yes --> page
  signin --> page
  signup --> profile(Settings: name, birthday #11):::post
  profile --> page(Lands on the creator's page)
  guest --> banned

  page --> firstQ{First creator they've joined?}
  firstQ -- Yes --> autoFav(Creator is favourited automatically):::tbd
  firstQ -- No --> favQ{Favourite this creator?}
  favQ -- Yes --> addFav(Taps favourite):::tbd
  favQ -- No --> todos
  autoFav --> todos
  addFav --> todos
  todos{Add to-dos first?}
  todos -- Yes --> addTodos(Adds to-dos #12):::post
  todos -- No --> banned
  addTodos --> banned

  banned{Banned from Cuppa?}
  banned -- Yes --> noJoin([No Join button for any creator])
  banned -- No --> live{Session live now?}
  live -- No --> countdown(Sees countdown to next session #16):::post
  countdown --> live
  live -- Yes --> join(Presses Join)
  join --> room(In session: sees and hears the host)

  room --> action{What now?}
  action -- Chat --> chat(Sends a message #10):::post
  chat --> chatMore{React or reply?}
  chatMore -- React --> msgReact(Reacts to a message):::tbd
  chatMore -- Reply --> thread(Replies in a thread):::tbd
  chatMore -- Neither --> back
  msgReact --> back
  thread --> back
  action -- Reaction --> sendReact(Sends a reaction to the room):::tbd
  sendReact --> back
  action -- Camera --> isGuest{Guest?}
  isGuest -- Yes --> guestCam(Can scroll others' cameras only, nudged to sign up #87):::post
  guestCam --> back
  isGuest -- No --> camAllowed{Host lets joiners use cameras? #22}:::post
  camAllowed -- No --> back
  camAllowed -- Yes --> camPerm{Browser camera permission?}
  camPerm -- Denied --> camHelp(Shows how to allow the camera)
  camHelp --> back
  camPerm -- Granted --> camToggle(Turns camera on or off)
  camToggle --> back
  action -- Settings --> settings(Session settings)
  settings --> hostAudio(Turns off host audio #18):::post
  settings --> sounds(Turns on focus sounds #18):::post
  settings --> fxOff(Turns special effects down or off #89):::post
  fxOff --> back
  hostAudio --> back
  sounds --> back

  room --> removed{Removed by host or mod?}
  removed -- Yes --> booted([Sees 'you were removed'])
  removed -- No --> ended{Session ended or joiner leaves?}
  ended -- No --> room
  ended -- Yes --> done([Session over: sees what they got done #12])

  back((Back to session)) --> room

  classDef post fill:#f2f2f2,stroke:#999,stroke-dasharray:5 5,color:#555
  classDef tbd fill:#fff7d6,stroke:#c9a400,stroke-dasharray:5 5,color:#5c4b00
```

## 2. Host (creator)

```mermaid
flowchart TD
  start([Creator wants to run a group]) --> hasAcct{Has an account?}
  hasAcct -- No --> signup(Signs up)
  hasAcct -- Yes --> signin(Signs in)
  signup --> setup
  signin --> setup

  setup{What first?}
  setup -- Settings --> settings(Makes group settings: name, camera rules):::tbd
  setup -- Branding --> brand(Picks font and colour palette #88):::post
  setup -- Effects --> makeFx(Creates special effects, e.g. hydrate fill, dubbii dust confetti #89):::post
  brand --> setup
  makeFx --> setup
  setup -- Schedule --> schedule(Creates a schedule #16):::post
  setup -- Go live --> start2(Starts a session now)
  settings --> setup
  schedule --> setup

  start2 --> link(Gets a shareable link)
  link --> share(Shares link)
  share --> live(Joins live: hosts the session)
  live --> room(In session: the only one with audio)

  room --> action{What now?}
  action -- Spotlight --> pick1(Picks a joiner)
  pick1 --> camOn{Joiner's camera on?}
  camOn -- No --> back
  camOn -- Yes --> guestQ{Joiner is a guest?}
  guestQ -- Yes --> back
  guestQ -- No --> spotlight
  spotlight(Spotlights joiner cam #9):::post
  spotlight --> back
  action -- Review --> pick2(Clicks a joiner)
  pick2 --> shared{Joiner shared to-dos?}
  shared -- No --> back
  shared -- Yes --> review(Reviews their to-dos #12):::post
  review --> back
  action -- Effects --> fx(Triggers a custom effect for everyone #89):::post
  fx --> back
  action -- Moderate --> mod(Admin settings)
  mod --> modAct{Which action?}
  modAct -- Erase chat --> erase(Erases chat #10):::post
  modAct -- Boot --> confirm{Confirm removing joiner?}
  confirm -- No --> back
  confirm -- Yes --> boot(Boots joiner #22):::post
  modAct -- Make a mod --> makeMod(Invites a mod: see flow 3 #23):::post
  erase --> back
  boot --> back
  makeMod --> back

  room --> endQ{End the session?}
  endQ -- No --> room
  endQ -- Yes --> over([Session ends for everyone])

  back((Back to session)) --> room

  classDef post fill:#f2f2f2,stroke:#999,stroke-dasharray:5 5,color:#555
  classDef tbd fill:#fff7d6,stroke:#c9a400,stroke-dasharray:5 5,color:#5c4b00
```

## 3. Mod

Post-MVP as a whole ([#23](https://github.com/hanoah/cuppa/issues/23)). A mod is a trusted member who handles chat and video problems so the host can keep hosting. Mods can't change group settings or remove the host.

```mermaid
flowchart TD
  start([Host makes a member a mod]):::post --> how{How?}
  how -- From member list --> promote(Host taps 'make mod'):::post
  how -- By link --> invite(Host sends a mod invite link):::post
  invite --> accept{Member accepts?}
  accept -- No --> notMod([Stays a regular member])
  accept -- Yes --> badge
  promote --> badge(Mod badge shows in session):::post

  badge --> joins(Joins a session like a joiner)
  joins --> room(In session, watching chat and cameras)
  room --> problem{Something wrong?}
  problem -- No --> room
  problem -- Yes --> kind{What kind?}

  kind -- Bad chat message --> hide(Hides or deletes the message #21):::post
  kind -- Bad video --> camOff(Turns off that joiner's camera #22):::post
  kind -- Keeps happening --> confirm{Confirm removing joiner?}
  confirm -- No --> back
  confirm -- Yes --> remove(Removes joiner from session #22):::post
  kind -- Targets the host or settings --> denied(Not allowed: mods can't change settings or remove the host):::post

  hide --> back
  camOff --> back
  remove --> back
  denied --> back

  room --> revoked{Host revokes mod?}
  revoked -- Yes --> member([Back to a regular member, powers gone])
  revoked -- No --> ends{Session ends?}
  ends -- No --> room
  ends -- Yes --> done([Leaves session, keeps mod role])

  back((Back to session)) --> room

  classDef post fill:#f2f2f2,stroke:#999,stroke-dasharray:5 5,color:#555
  classDef tbd fill:#fff7d6,stroke:#c9a400,stroke-dasharray:5 5,color:#5c4b00
```

## Open questions

- Guests can join without an account but can't share their camera or be spotlighted ([#87](https://github.com/hanoah/cuppa/issues/87)). Is guest join in the MVP, or after it?
- Is a special effect set off by a button, or by the host saying its phrase out loud? See #89.
- Should reactions, threaded chat replies and group settings get their own issues?
