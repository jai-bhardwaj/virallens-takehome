# Motion spec

Every animation uses the shared tokens in `apps/web/src/app/globals.css` (mirrored in `apps/web/src/lib/motion.ts`). With reduced motion turned on, `--move` is 0: things fade but don't slide or scale, and loops stop.

## Tokens

| Token | Value | Used for |
|---|---|---|
| `--dur-press` | 100 ms | A button going down |
| `--dur-fast` | 150 ms | Hover and colour changes |
| `--dur-pop` / `--dur-pop-out` | 180 / 130 ms | Menus and popovers in / out |
| `--dur-exit` | 220 ms | Sheets, panels and rows leaving |
| `--dur-msg` | 250 ms | A message rising in, the Files panel entrance |
| `--dur-panel` | 360 ms | Sheets, panels and tab pages coming in |
| `--dur-settle` | 450 ms | Spring settles, the sidebar's width |
| `--ease-out` | cubic-bezier(0.2, 0.8, 0.2, 1) | Fades, rises, anything leaving |
| `--ease-ios` | cubic-bezier(0.32, 0.72, 0, 1) | Sheets and panels (iOS sheet curve) |
| `--spring` | linear() spring | Folder expand, the + button |

## Interactions

| Interaction | Animation | Duration | Easing |
|---|---|---|---|
| Button press | Shrinks 3 % (full-width rows darken instead) | press | ease-out |
| Menus and popovers (scope, file, folder, account) | Scale 96 % to 100 % and fade from the trigger's corner; quicker out | pop / pop-out | ease-ios in, ease-out out |
| Slash command menu (new) | Same as menus from the ask box's corner, rows rise 25 ms apart | pop | ease-ios |
| Phone sheets (menus, Move, History, source) | Slide up from the bottom over a fading dim; drag down to dismiss, springs back if let go early | panel / exit | ease-ios |
| Dialogs and confirms | Dim fades, panel scales up from just below the centre | pop | ease-ios |
| Toasts | Rise and fade in at the bottom, fade out | pop / exit | ease-out |
| Hover notes (hidden-instructions) | Fade in | pop | ease-out |
| Files panel entrance (new) | Parts come in top to bottom, each sliding 6 px down into place, 30 ms apart; rows past the tenth come in together. Desktop: once after the loader. Phone: each time the Files tab opens | msg | ease-out |
| Desktop sidebar open / close | Width eases open or shut and the chat moves with it, no overshoot; items stagger in on open, fade out on close | side (280 ms) | ease-ios |
| Phone Files / Chat tabs | Pages slide across | panel | ease-ios |
| Folder expand / collapse | Height and fade | settle | spring |
| File row added / removed | Rises in; slides 12 px left and collapses out | settle / exit | ease-ios / ease-out |
| Drag a file to a folder | Folder row highlights as the drop target; the Files panel gets an inset ring for a drop from the desktop | fast | ease-out |
| Message sent | Bubble rises 8 px and fades in | msg | ease-out |
| Answer thinking | Three dots pulse; stages fade in | 1.2 s loop | ease-in-out |
| Answer streaming | Caret blinks while text arrives | 1 s loop | steps |
| Sourced badge and chips (new stagger) | Badge, then each source chip, rise 40 ms apart | pop | ease-out |
| First verified answer | The badge glows twice | 1.4 s | ease-out |
| Source viewer | Third column opens by width (wide screens), slides over the chat (laptops), sheet (phones); passage fades in | panel | ease-ios |
| Quoted words in a source (new) | A short glow when the passage opens | settle | ease-out |
| History | Dropdown pops from the button; sheet on phones | pop / panel | ease-ios |
| Theme switch | Whole page cross-fades once | 300 ms | ease-out |
| Sign in / sign up steps | Forward slides in from the right, back from the left | panel | ease-ios |
| Loading | The logo loader, then the app fades in | screen | ease-out |
| Skeletons | Shimmer sweep | 1.6 s loop | linear |
| Empty states | Rise in | settle | ease-ios |
| + button (phone) | Springs in | settle | spring |
