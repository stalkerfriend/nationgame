# Nation Game

A play-by-web home for Nation Game campaigns: turn sheets that do their own arithmetic, a GM workbench, and a market that moves with supply and demand. The GM stays in charge. The site keeps the ledger.

- **Players** fill in their turn sheet over days or weeks: it saves as they type, co-leaders can share a sheet, and **Submit** locks it in.
- The sheet follows the rulebook's order: Finance → Trade → Asset generation → Stockpile → Industry → Military → Recon → Operations → Influence → Intrigue → Agents → Narrative. Everything is calculated: taxes, asset output, factory work, construction costs and discounts, index raises, training, HQ capacity, influence and intrigue pools, counter-intrigue.
- **The ledger** beside the sheet shows money and every resource after each step. Using something before you have it, overspending, unspent Influence and full bases are flagged, never blocked.
- **The GM** gets a dashboard for each phase: set up the world, watch sheets come in, close the turn, read each sheet, write each nation's report, adjust holdings (sabotage, losses, captures), update the map and newspaper, check next turn's prices, then **release every turn at once**.
- **The market** moves each turn on imbalance, not volume: price pressure = (bought − sold) ÷ (bought + sold + depth), scaled by a sensitivity, capped per turn, kept between a GM-set floor and ceiling. The GM previews every new price and can override or freeze any item.
- **Everything comes from the scenario**: items and prices, indices and their costs, asset types, unit types with points and combat stats, and the rule numbers (tax rate, city multiplier, disruptions, food, influence bandwidth, steps per level, HQ capacity, training slots…). It starts from the October 1973 market sheet; change anything.
- **Diplomacy**: nations propose agreements to each other: goods and money in either direction, once or every turn, secret or public, with deferred IOUs (“paid when the war ends”) settled later with one click. Accepted agreements appear on both turn sheets automatically; if the giver can’t deliver, the receiver only gets what arrived. Proposals to NPC nations go to the GM, and public treaties show in the World tab.
- **The GM's to-do list**: when the turn closes, every operation, intrigue effort, influence push, recon request, HQ movement order, agent order, multi-turn project, NPC trade, hard-to-get purchase, press release and note to the GM becomes a task. Each one comes with the numbers already looked up (counter-intrigue vs. points committed, who holds the target and what's stationed there), and two nations hitting the same place are grouped together. The GM ticks tasks off, writes what happened, rolls combat dice for any HQ from its units' stats, and sends the notes into each nation's report with one click.
- **The map**: the GM uploads the campaign map (up to about 6,000 pixels across) and clicks inside each region to outline its territory. The fill follows the borders drawn on the map, sealing small gaps where rivers or roads cross a border; where a river *is* the border, the GM picks its colour with the eyedropper and ticks it. A trace-by-hand tool covers anything else. Territories are tinted in their owner's colour with their flag on top, contested ones are hatched, and influenced ones get a dashed edge. HQs appear as counters wherever they're stationed. The GM places markers (cities, ports, forts, battles, notes) that are public, GM-only, or seen only by chosen nations, and can hold them back until the turn is released. **Fog of war** is a per-game setting: by default each nation sees other nations' HQs only in or next to its own land and HQs, plus any the GM reveals. Players plot routes for their HQs by clicking territories; routes go on the turn sheet and into the GM's to-do list with border and range checks, and the GM moves the counters one at a time or all at once. Anyone can download a picture of the map as they see it.
- **The GM can view the game as any nation**, read-only, to see exactly what its players see.
- **PDF copies**: save any turn, every turn, or the current sheet as a clean printable document.
- Also: NPC nations, territories with disruptions and influence, a GM desk thread per nation, a newspaper per turn, opening reports, images in reports and narratives, flags, an archive of every past sheet and report, deadlines, and a full backup download.

## Putting it online

It runs on Cloudflare, exactly like the Kriegsspiel table: no terminal needed.

1. **Make a GitHub repository.** Go to <https://github.com/new>, name it `nation-game`, make it private, and create it *without* a README.
2. **Upload the files.** On the new repository's page, click **uploading an existing file**, then drag in everything from the unzipped `nation-game` folder: the `public`, `src` and `test` folders and every file next to them. Click **Commit changes**.
3. **Connect it to Cloudflare.** In the Cloudflare dashboard, create a new Worker the same way you did for the Kriegsspiel: choose to import a Git repository, pick `nation-game`, keep the suggested settings, and deploy.
4. **Open it.** Cloudflare shows the address (something like `nation-game.<your-account>.workers.dev`). Choose **Create game** and bookmark the GM link it gives you; the dashboard can copy it again any time.

After that, Cloudflare republishes the site whenever the repository changes. Games keep their data through updates.

## Running a game

1. **Create game.** You're its GM. Copy your GM link somewhere safe.
2. **Rules and scenario**: check prices, assets, indices and house rules.
3. **Factions and players**: add player nations and NPC nations. Add each player and send them their invite link privately (by DM, not in a public channel). If a link leaks, replace it.
4. **Map and news**: add territories (there's a paste-many box), owners, features and disruptions, and the opening newspaper.
5. For each nation, set **starting holdings** and an **opening report**, then **Start Turn 1**.
6. Each turn: players submit → you **close the turn** → **Process turn** for each nation (report + holdings) → update the map, market and newspaper → **Release** the next turn to everyone.

Whoever controls the Cloudflare account can read the game data, secret operations included. In a game built on intrigue, agree up front who that is.

## How it's built

| File | What it does |
|---|---|
| `public/index.html` | The page and its look |
| `public/app.js` | The turn sheet, ledger and GM screens in each browser |
| `public/shared.js` | The rules: scenario template, the ledger, the market. Used by both the browser and the server |
| `src/worker.js` | The front door: serves the pages and starts new games |
| `src/game.js` | One game: holds its state, checks who may see and do what, runs the turn cycle |
| `test/engine.test.js` | Checks the rules, including a replay of Remelso Turn 05 |
| `wrangler.jsonc` | Cloudflare settings |

It runs on Cloudflare Workers with one Durable Object per game. Fonts (Barlow Semi Condensed and Source Serif 4, both under the SIL Open Font License) are served from `public/fonts`.

## What's next

- **The council**: sessions of numbered proposals, votes with comments, and public tallies. Off by default; the GM switches it on for games that use it, so players never see it otherwise.
- **Discord notifications** (parked for now): a post in your channel when a turn opens, when the deadline nears, and when turns are released.
- **Nation builder**: point-buy starting forces, indices and assets for the GM to approve.
- **Polish**: a disaster builder for the GM, the chronicle.
