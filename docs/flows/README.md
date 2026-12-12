# MVP user flows

Three flowcharts, one per role: the joiner (audience member), the host (creator) and the mod. They started from the founder's sketches and add the decision points a real build has to handle.

## How to read them

- Rounded boxes are steps, diamonds are decisions, and stadium shapes are where a flow starts or ends.
- Solid boxes are in the MVP today: a host starts a session, joiners join by link, and everyone shares one focus timer ([#7](https://github.com/hanoah/cuppa/issues/7)).
- Dashed grey boxes come from the sketches but are post-MVP. Each one names its issue.
- Dashed yellow boxes are ideas with no issue yet, or that still need defining.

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
  hasAcct -- No --> signup(Creates an account)
  signup --> profile(Settings: name, birthday #11):::post
  hasAcct -- Yes --> signedIn{Signed in?}
  signedIn -- No --> signin(Signs in)
  signedIn -- Yes --> page
  signin --> page
  profile --> page(Lands on the creator's page)

  page --> fav{Favourite this creator?}
  fav -- Yes --> saveFav(Creator saved via URL link):::tbd
  fav -- No --> todos
  saveFav --> todos
  todos{Add to-dos first?}
  todos -- Yes --> addTodos(Adds to-dos #12):::post
  todos -- No --> live
  addTodos --> live

  live{Session live now?}
  live -- No --> countdown(Sees countdown to next session #16):::post
  countdown --> live
  live -- Yes --> join(Presses Join)
  join --> allowed{Allowed in? not removed}
  allowed -- No --> blocked([Sees 'you can't join this session'])
  allowed -- Yes --> room(In session: sees shared focus timer)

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
  action -- Camera --> camAllowed{Host lets joiners use cameras? #22}:::post
  camAllowed -- No --> back
  camAllowed -- Yes --> camPerm{Browser camera permission?}
  camPerm -- Denied --> camHelp(Shows how to allow the camera)
  camHelp --> back
  camPerm -- Granted --> camToggle(Turns camera on or off)
  camToggle --> back
  action -- Settings --> settings(Session settings)
  settings --> hostAudio(Turns off host audio #18):::post
  settings --> sounds(Turns on focus sounds #18):::post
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
  setup -- Settings --> settings(Makes group settings: name, brand, camera rules):::tbd
  setup -- Schedule --> schedule(Creates a schedule #16):::post
  setup -- Go live --> start2(Starts a session now)
  settings --> setup
  schedule --> setup

  start2 --> link(Gets a shareable link)
  link --> share(Shares link)
  share --> live(Joins live: hosts the session)
  live --> timer(Starts the shared focus timer)
  timer --> room(In session)

  room --> action{What now?}
  action -- Spotlight --> pick1(Picks a joiner)
  pick1 --> camOn{Joiner's camera on?}
  camOn -- No --> back
  camOn -- Yes --> spotlight(Spotlights joiner cam #9):::post
  spotlight --> back
  action -- Review --> pick2(Clicks a joiner)
  pick2 --> shared{Joiner shared to-dos?}
  shared -- No --> back
  shared -- Yes --> review(Reviews their to-dos #12):::post
  review --> back
  action -- Effects --> fx(Special effect 1 or 2):::tbd
  fx --> back
  action -- Timer --> timerCtl(Pauses, resumes or resets timer)
  timerCtl --> back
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
  kind -- Noisy joiner --> mute(Mutes the joiner):::post
  kind -- Keeps happening --> confirm{Confirm removing joiner?}
  confirm -- No --> back
  confirm -- Yes --> remove(Removes joiner from session #22):::post
  kind -- Targets the host or settings --> denied(Not allowed: mods can't change settings or remove the host):::post

  hide --> back
  camOff --> back
  mute --> back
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

- Do joiners need an account in the MVP, or can they join by link as a guest? This depends on [#4](https://github.com/hanoah/cuppa/issues/4).
- What are special effects 1 and 2?
- Should a favourite creator be saved by visiting their URL, or by a button on their page?
- Should reactions, threaded chat replies and group settings get their own issues?
