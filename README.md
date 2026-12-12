# dispos

Daniels personlige app-portal. Next.js (App Router) på Vercel.

Hvert værktøj ligger i sin egen mappe under `app/` og registreres i `lib/tools.ts`.

## Værktøjer

### Strøm (`/strom`)

Erstatning for Min Strøm: elpriser og forbrug uden abonnement.

- **Priser**: dagens priser pr. time eller kvarter og fra ca. kl. 13 også morgendagens. Pris = (spotpris + net- og systemtariffer + elafgift + evt. tillæg) × 1,25. "Lige nu" med fordeling, laveste/højeste/gennemsnit, billigste 3 timer i træk. Farver: billig < 90 % af dagens snit, dyr > 115 %.
- **Forbrug**: Dag (pr. time), Måned (pr. dag, udgift opad og snitpris nedad som i Min Strøm, plus sammenligning med samme måned sidste år), År (pr. måned) og Årrække.
- **Kilder**: spotpriser fra Energi Data Service (`DayAheadPrices` pr. kvarter fra 1. okt. 2025, før det `Elspotprices` pr. time). Måledata (køb E17, salg E18) og aktuelle tariffer/abonnementer fra Eloverbliks Customer API (`lib/strom/eloverblik.ts`). Ældre tariffer slås op i `DatahubPricelist` ud fra navn og netselskabets GLN; findes de ikke, bruges de ældste kendte som skøn (markeret med *). Elafgiften tages fra Skattestyrelsens satser pr. periode (`lib/strom/elafgift.ts`, 0,8 øre i 2026–27).
- **Indsamling**: `/api/strom/sync` henter priser for i dag/i morgen, tariffer (én gang i døgnet), de seneste 10 dages måledata og derefter historik bagud 60 dage ad gangen (op til 5 år). Alt gemmes dag for dag i Redis undervejs (`strom:m:<dag>`, `strom:s:<dag>`, opsummeringer i `strom:sum`), så intet tabes ved afbrydelse. GitHub Actions kører den kl. 05:15, 12:05, 13:05 og 17:30 UTC (`.github/workflows/strom.yml`), og siden kører den selv, når den åbnes (hvis det er over 3 timer siden, eller historikken ikke er færdig).
- **Indstillinger**: leverandørens tillæg pr. kWh, abonnement pr. måned og fradrag i salgsprisen. Ændringer regner alle dage om.
- Udgiften pr. dag er den variable pris (kWh × pris pr. kvarter/time). Faste abonnementer vises separat pr. måned.
- Logikken er ren TypeScript med tests: `lib/strom/calc.ts`, `parse.ts`, `strom.test.ts`.

### Solceller (`/solceller`)

Regner time for time ud, hvad solceller og batteri faktisk sparer, ved at sammenligne tre scenarier:

| Scenarie | Sådan |
|---|---|
| **Faktisk** | Købt og solgt ifølge Min Strøm |
| **Kun sol** | Underskud købes, overskud sælges samme time |
| **Uden anlæg** | Hele husforbruget købes til timens pris |

Husforbrug pr. time = købt + sol + afladet − solgt − opladet.

- **Min Strøm** (måler + priser) hentes på serveren: `lib/minstrom.ts`, `app/api/solceller/route.ts`.
- **SunMate** (produktion, op/afladning): API'et har kun dagens tidslinje, så den samles løbende. GitHub Actions kalder `/api/sunmate/collect` hvert 20. minut (`.github/workflows/sunmate.yml`), som regner watt om til kWh pr. time og gemmer i Upstash Redis. Historik før indsamlingen indlæses som CSV med timetal på siden og gemmes på serveren via `/api/sunmate/import` (automatisk indsamlede timer overskrives ikke), så filen kun skal indlæses én gang.
- Siden henter selv data, når den åbnes, og viser den seneste hele dags besparelse øverst. Måleren fra Min Strøm er typisk et døgn bagud.
- Beregningen er ren TypeScript uden afhængigheder: `lib/solar/engine.ts` med tests i `engine.test.ts`.

### Træning (`/traening`)

Træningslog til hjemmeprogrammet (4 styrkepas + 2 intervalpas om ugen).

- **Træn**: ugens dage øverst, dagens pas med farve og fremskridt. Rygopvarmning før styrkepas med en guidet timer (fuld skærm, nedtælling, bip ved skift, holder skærmen tændt). Hver øvelse har et almindeligt dansk navn, en kort forklaring og et link til en video. Tallene er udfyldt ud fra sidste gang, og man trykker ✓ ved hvert sæt, man har lavet. Kun sæt med ✓ bliver gemt.
- **Ur**: "Start dagens træning" låser op og starter uret. ▶ starter et sæt, ✓ afslutter det. Tiden deles i aktiv (sæt og opvarmningstimer), pause (op til 2 min efter hver aktiv periode) og spildtid, og gemmes med passet (`lib/traening/timing.ts`).
- **Fremgang**: træninger pr. uge, vægt og mål om maven siden start, og styrke pr. øvelse over tid.
- **Vægt**: vægt og mål om maven med grafer.
- **Tidligere**: alle træninger med mulighed for at slette.

**Sættimer:** ▶ ved et sæt åbner en timer i fuld skærm med 5 sekunders nedtælling (tid til at stille sig klar, tæller ikke som aktiv tid) og derefter rytme pr. øvelse (fx 2 sek ned/1 sek op, 1 sek op/2 sek ned for curl og roning, op/hold 2 sek/ned for hoftehævning og armløft) med en løbebar i høj opløsning for hver fase, bip ved hvert skift og tælling af gentagelser, indtil man trykker Færdig. Bagefter bekræftes antal og kg, og en pausenedtælling starter (2 min for ben, 1½ min for øvrige styrkeøvelser, 1 min for mave/core) med bip de sidste 3 sek og visning af næste sæt. Lyd kan slås fra.

**Vægtforslag:** første gang en vægtøvelse laves, er sæt 1 et testsæt med et forsigtigt startgæt ud fra kropsvægt, erfaring og evt. køn ("Om dig" under Vægt). Ud fra antallet i testsættet beregnes vægten til resten (Epley). Derefter foreslås mere vægt, når alle sæt når toppen af intervallet (større spring, hvis man er langt over), og mindre, når man er langt under. Logikken ligger i `lib/traening/loads.ts` og `suggest()` i `logic.ts`.

**Kalorier:** et skøn som interval ud fra MET-værdier i 2024 Adult Compendium of Physical Activities (kcal ≈ MET × kg × timer, brutto). I sættene: vægte 5,0–6,0 MET, kropsvægt 3,8–6,5, planke/mave 2,8–3,8, intervaller og bjergbestiger 7,5–8,8; pauser 1,5–2,0; opvarmning 2,8–3,5. Sættid fra uret, ellers antal × rytme. Kun aktiv træning tæller (sæt, pauser op til den foreskrevne og opvarmning), ikke spildtid. Vises i en opgørelse efter gemt træning, ved hver træning under Tidligere og som graf pr. uge under Fremgang (`lib/traening/calories.ts`).

**Spring over:** menu med tre valg: *Spring dagen over* (hviledag, rækken rykker et pas, så i morgen er som planlagt), *Hviledag – passet venter* (dagens pas flyttes til i morgen) og *Tag næste pas i dag*. Hviledagen gemmes som `restDate` (og `restFrom`) på næste-pegeren og vises som "hvil" i ugestriben; "Træn alligevel" fortryder.

**Rolig opstart:** færre sæt de første uger ud fra erfaring (`lib/traening/ramp.ts`). Ny: 3 uger (2 · 2 · alle minus 1 sæt; 6/8/10 intervalrunder; stop med 3–4 → 2–3 gentagelser i reserve). Lidt erfaren: 2 uger. Øvet: ingen. Regnes fra første gemte træning. Kan slås til/fra under Vægt → Om dig og fra 🌱-mærket på passet. Grundlag: ACSM (1 sæt virker for begyndere de første måneder) og "repeated bout effect" (et første pas med få sæt beskytter næsten lige så godt mod ømhed; Nosaka m.fl. 2001, Howatson m.fl. 2007).

**Gåtur og løbetur:** konditionspas kan tages som intervaller, gåtur eller løbetur (sidste valg huskes). Turen måles med telefonens GPS (filtrerer unøjagtige punkter, stilstand og urealistiske spring; pause trækkes fra), eller distance og tid skrives selv. Forbrænding ud fra gennemsnitsfarten med MET fra 2024 Compendium (gang 2,3–8,5 MET ved 2,4–8,5 km/t, løb 6,0–19,0 ved 6,4–19,3 km/t), ±10 % (`lib/traening/cardio.ts`, `app/traening/Cardio.tsx`). Appen skal være åben under turen; huller bliver til lige linjer.

**Fremgangsbilleder:** under Fremgang kan man tage billeder (Før/Undervejs/Efter, forfra/fra siden). De skaleres ned i browseren (ca. 1280 px + lille 320 px-udgave) og gemmes privat pr. person i Redis (`<præfiks>photos`, `photo:<id>`, `thumb:<id>`) via `app/api/traening/fotos`. Første og nyeste billede vises side om side med vægtændring, og sammenligningen dukker op som pop-up højst hver 14. dag. Efter en gemt træning minder appen om vægt/mål (hver 7. dag) og billede (hver 14. dag), når det er tid.

**Mit udstyr:** øverst under "Træn" sætter man hak ved det udstyr, man har (håndvægte, pull-up-stang, bænk, elastikbånd, stol). Hver plads i et pas har alternativer i prioriteret rækkefølge (`slots` i `program.ts`), og `resolveDay()` vælger det første, man kan lave. Med håndvægte bruges programmet med 6 pas, uden håndvægte kropsvægt-programmet. Valget gemmes pr. person (`meta.equipment`). En test gennemgår alle 32 kombinationer af udstyr.

**Deling med venner og familie:** under fanen "Inviter" (kun for ejeren) laves personlige links (`/t/<token>`). Linket sætter en cookie (`dispos_traening`), som giver adgang til `/traening` og `/api/traening` og intet andet. Resten af dispos kræver stadig `DISPOS_PASSWORD` (se `middleware.ts`). Hver inviteret har sine egne data under `traening:u:<id>:*`, mens ejerens data ligger under de oprindelige `traening:*`-nøgler. Kun en sha256-hash af tokenet gemmes (`traening:tokens`, `traening:users`). Logikken ligger i `lib/traening-users.ts` og `lib/traening/invite-core.ts`.

Programmet ligger i `lib/traening/program.ts`, logikken i `lib/traening/logic.ts` (tests i `logic.test.ts`). Data gemmes i Upstash Redis (`traening:sessions`, `traening:body`) via `app/api/traening/route.ts`.

### Massage (`/massage`)

Daniel og Sofie masserer hinanden: **tirsdag masseres Daniel, torsdag Sofie**.

- **Udseende**: eget mørkt "spa"-tema med bundbjælke (I aften · Ønsker · Regnskab · Del). Kroppene er glatte silhuetter set bagfra (blå mand, lyserød kvinde) med blød glød på stederne (`app/massage/Body.tsx`, `body-geometry.ts`).
- **Steder** (i den rækkefølge massagen går): fødder → lægge → lår → baller → lænd → ryg → skuldre → overarme → underarme → hænder → nakke. Standard 45 min, nakken mest (7 min).
- **Grænser**: en massage er højst **45 min** i alt — også med gæld og +1. Højst 15 min pr. sted; over 10 min deles stedet i **2 omgange**. Omgang 2 af alle store steder kommer samlet lige før nakken.
- **Sider**: steder med to sider (fødder, lægge, lår, baller, over-/underarme, hænder) deles i to: først højre, så venstre. Kroppen viser, hvilken side der er i gang.
- **Gør klar**: 10 sekunder før første sted og 10 sekunder mellem hvert sted til at komme olie på. Stemmen siger, hvad der kommer, og "Start", når tiden går. ▶ springer pausen over.
- **Timeren** (fuld skærm) **går selv videre**, når tiden for et sted er gået — man behøver ikke røre telefonen. Serveren gør det også, hvis ingen telefon er tændt (`settle()` i `core.ts`, kaldes ved hver forespørgsel). "+1" giver ekstra tid (op til grænsen) og tæller i regnskabet.
- **Stemme**: under Ønsker vælges stemmen pr. telefon. Er Azure sat op, bruges Microsofts naturlige stemmer Christel eller Jeppe (`lib/massage-tts.ts`, `/api/massage/tal`; hver sætning hentes én gang og gemmes i Redis). Ellers vælges telefonens bedste danske stemme automatisk (premium > forbedret > standard).
- **Talte kommandoer** (`app/massage/voice.ts`): "Vi starter med højre fod i halvandet minut", "Skift til venstre fod i halvandet minut", "Nu nakken i 6 minutter", "Skuldrene igen, andet sæt …", "Færdig". Kun den telefon, der trykkede Start (eller slog 🔊 til), taler.
- **Fælles på begge telefoner**: massagen gemmes på serveren (`massage:active`) med serverens tidsstempler, og telefonerne henter hvert 2. sekund (ellers hvert 10.). Tryk sender den tilstand, telefonen så (`rev`), så to samtidige tryk ikke springer et sted over.
- **Ønsker**: hver skriver sit eget (tryk på kroppen eller skydere, tryk, note). Ønsket bruges som plan, når man selv skal masseres, og vises for den anden.
- **Regnskab**: al faktisk givet tid lægges sammen (tovtrækning). Skylder man, lægges tiden oveni næste gang, hvis der er plads inden for de 45 min og 15 min pr. sted — ellers venter den. Varmekort på kroppene og tidslinje over tidligere massager.
- **Del** (kun Daniel): personligt link til Sofie (`/m/<token>`), som sætter en cookie (`dispos_massage`) med adgang til kun `/massage` og `/api/massage`. Kun en sha256-hash gemmes (`massage:partner`).

Logikken ligger i `lib/massage/core.ts` (tests i `core.test.ts`), data i `lib/massage-store.ts` (`massage:active`, `massage:sessions`, `massage:wishes`, `massage:partner`).

## Login og app

- **Inviterede**, der åbner forsiden (fx når dispos er føjet til hjemmeskærmen), sendes direkte til deres egen app (`/massage` eller `/traening`).
- **Login:** browsere logger ind på `/login` og huskes i 400 dage med en cookie (`dispos_auth`, en HMAC af `DISPOS_PASSWORD`). Skiftes koden, bliver alle logget ud. Scripts (Home Assistant, curl) kan stadig sende koden som Basic Auth. Logikken ligger i `lib/auth.ts` og `middleware.ts`.
- **Som app (PWA):** `app/manifest.ts`, ikoner i `public/icons/` og `public/apple-touch-icon.png`, service worker i `public/sw.js` (gemmer kun Next.js' statiske filer, aldrig data; viser `public/offline.html` uden net). Disse filer kan hentes uden login.
- Installér: iPhone → Safari → Del → *Føj til hjemmeskærm*. Android → Chrome → ⋮ → *Installer app*.

## Miljøvariabler (Vercel → Settings → Environment Variables)

| Navn | |
|---|---|
| `DISPOS_PASSWORD` | Påkrævet. Adgangskode til hele siden. |
| `MINSTROEM_API_KEY` | Nøgle fra Min Strøm-appen (kræver Min Strøm Plus). |
| `MINSTROEM_ADDRESS_ID` | Valgfri, hvis kontoen har flere adresser. |
| `SUNMATE_API_TOKEN` | SunMate → Integrations → Manage API Tokens (rettigheder: `assets:read`, `live_dashboard:read`). |
| `SUNMATE_ASSET_ID` | Valgfri. Ellers bruges den første inverter. |
| `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` | Valgfri. Naturlig dansk stemme i massage-appen. Opret en *Speech*-ressource i Azure-portalen, og kopiér nøgle og region (fx `westeurope`). |
| `ELOVERBLIK_REFRESH_TOKEN` | Strøm: refresh-token fra eloverblik.dk → log ind → dit navn → *Datadeling* → *Opret token* (ikke "Del via link"). Kræver en ny deploy, før den virker. |
| `ELOVERBLIK_METERING_POINT` | Valgfri. Målepunkts-id, hvis der er flere forbrugsmålepunkter. |
| `STROM_PRICE_AREA` | Valgfri. `DK1` (standard, Jylland/Fyn) eller `DK2`. |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Sættes automatisk, når Upstash for Redis forbindes under Vercel → Storage. |

GitHub-secret (Settings → Secrets and variables → Actions): `DISPOS_PASSWORD`, så indsamlingen kan logge ind.

## Udvikling

```bash
npm install
npm run dev
npm test
```
