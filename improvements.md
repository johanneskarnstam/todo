# Produktförbättringar och refaktoreringar

Den här listan bygger på en genomgång av kodbasen på version 1.17.0. Den skiljer på sådant som saknas, sådant som redan finns men behöver kompletteras och interna refaktoreringar. Prioriteringen väger användarnytta, datatillförlitlighet och genomförbarhet.

## Nuläge: funktioner som redan finns

Förslagen nedan ska bygga vidare på befintligt beteende, inte återinföra redan levererade funktioner:

- Global sökning söker i uppgiftstitlar, anteckningar, taggar och listnamn. Resultaten omfattar även listor och taggar, och uppgifter kan filtreras på prioritet.
- Uppgifter har prioritet, status, arkivering, Min dag, taggar, delsteg, externa länkar, relaterade uppgifter och flera påminnelser.
- Listor och mappar har sortering och egna visningsinställningar. Uppgifter och delsteg kan sorteras med drag-and-drop.
- Inställningar har grundläggande JSON-import, JSON-export och återställning av säkerhetskopia.
- Det finns stöd för offline-cache, optimistiska ändringar, lokala påminnelser och serverhanterade pushpåminnelser.

Kvarvarande luckor i nuvarande implementation:

- Sökningen omfattar inte delsteg eller strukturerade filter för datum, status och lista.
- Översättningsordboken finns i `src/i18n/index.ts`, men den används inte av gränssnittet. README:s påstående om ett fungerande svenskt/engelskt gränssnitt behöver därför antingen realiseras eller korrigeras.

## Prioritet 1: datatillförlitlighet och daglig användning

### 1. Fullständig och säker säkerhetskopiering

**Status: genomfört i 1.17.0.**

- Exporten använder formatversion 3 och en fristående parser validerar hela filen, inklusive alla referenser, innan några skrivningar eller inställningsändringar görs.
- Återställningen visar antal mappar, listor, uppgifter och delsteg och varnar om vad som uppdateras samt att ett skrivfel kan ge en delvis genomförd återställning.
- Round-trip bevarar uppgiftsmetadata, flera påminnelser, tidszoner, externa länkar, relaterade uppgifter, listinställningar och delsteg.
- Formatversion 2 migreras vid inläsning, medan okända versioner och ogiltiga referenser avvisas utan sidoeffekter.
- Parser-, round-trip- och UI-tester täcker även att ogiltiga säkerhetskopior inte ändrar data eller inställningar.

Relevanta delar: [SettingsView.vue](src/views/SettingsView.vue), [taskStore.ts](src/stores/taskStore.ts), [taskNormalization.ts](src/utils/taskNormalization.ts).

### 2. Ångra ska återställa hela uppgiften

**Status: genomfört i 1.17.0.**

Ångra återställer nu uppgiftens datum, tidszon, påminnelser, externa länkar, relationer, taggar, prioritet, status och arkiveringsläge samt de borttagna delstegen. Firestore-skrivningen utelämnar valfria fält som saknar värde. Store-testet verifierar återställd metadata och länkar; E2E-testet täcker ångra-flödet i mockläget inklusive delsteg.

Relevanta delar: `deleteTask` och `restoreTask` i [taskStore.ts](src/stores/taskStore.ts).

### 3. Återkommande uppgifter

Stöd dagliga, veckovisa, månadsvisa och anpassade intervall för rutiner och återkommande arbete.

- Låt användaren välja veckodagar, intervall och eventuellt slutdatum.
- Skapa nästa förekomst när en uppgift slutförs; skriv inte över historiska förekomster.
- Definiera hur förfallodatum, tidszon, delsteg och påminnelser förs vidare.
- Visa nästa förekomst innan den sparas och gör det enkelt att pausa eller avsluta en serie.

### 4. Daglig planering med tydlig överföring

Gör Min dag användbar som en daglig plan, inte en beständig markering som lätt samlar gamla uppgifter.

- Lägg till en morgon-/dagsavslutsvy för slutförda, kvarvarande och försenade uppgifter.
- Erbjud uttryckliga val för att behålla, flytta till ett datum eller ta bort uppgifter från Min dag.
- Ändra aldrig användarens plan tyst vid midnatt; gör överföring och eventuell återställning förutsägbar.

### 5. Gör sökningen till en arbetsvy

Bygg vidare på befintlig sökning i [SearchView.vue](src/views/SearchView.vue).

- Ta med delsteg och visa vilken del av uppgiften som matchade.
- Lägg till filter för lista, status, förfallodatum, arkiverade/slutförda uppgifter och prioritet.
- Gruppera resultat per lista och behåll filter i URL:en så att en sökning kan delas eller bokmärkas.
- Låt användaren spara återanvändbara filter som egna smarta vyer.
- Lägg till en tangentbordsgenväg till sökfältet och tydlig återställning av filter.

## Prioritet 2: snabbare arbetsflöden

### 6. Snabbregistrering med datum och taggar

Låt användaren skriva exempelvis `Boka besiktning på fredag #bil` och visa en redigerbar tolkning innan uppgiften skapas.

- Börja med en deterministisk parser för svenska och engelska uttryck, inte en AI-funktion som kan tolka tyst fel.
- Visa datum, tid, lista och taggar som separata fält innan sparning.
- Bevara vanlig text när en del av uttrycket inte känns igen.

### 7. Mallar för uppgifter och listor

Spara en uppgift med delsteg som mall för återkommande projekt, checklistor eller rutiner.

- Skapa en ny uppgift eller lista från en mall utan att kopiera gamla datum, status eller historik.
- Tillåt redigering och borttagning av mallar.
- Låt en mall innehålla delsteg, standardtaggar och valfri prioritet.

### 8. Massåtgärder

Lägg till flerval i listor och sökresultat för att flytta, arkivera, slutföra, tagga eller sätta datum på flera uppgifter samtidigt. Visa antal markerade uppgifter och erbjud ångra vid åtgärder som kan göras reversibla.

### 9. Lägg till i kalender

Det finns redan en testad URL-byggare för Google Kalender i `src/utils/googleCalendar.ts`, men ingen användning i gränssnittet. Antingen erbjud en tydlig åtgärd för att skapa en kalenderhändelse från en uppgift med förfallodatum, eller ta bort den oanvända koden. Beskriv funktionen som export/öppning av en kalenderhändelse, inte som tvåvägssynkronisering.

### 10. Synkroniseringsstatus som går att lita på

Visa skillnaden mellan att enheten saknar nätverk och att Firestore faktiskt har väntande ändringar. Ge användaren begriplig återkoppling om lokalt sparat, synkroniserat eller misslyckat samt möjlighet att försöka igen. `navigator.onLine` är bara en nätverkssignal och bevisar inte att Firebase är nåbart.

## Prioritet 3: större produktbeslut

### 11. Delade listor

Stöd inbjudningar, roller, ägarskap och ändringar från flera användare. Detta är en större arkitekturförändring: nuvarande data och Firestore-regler är användarägda under `/users/{userId}`. Ta fram datamigrering, behörighetsmodell, regler och emulatorbaserade tester innan UI-arbete påbörjas.

### 12. Historik och aktivitet per uppgift

Visa när en uppgift skapades, slutfördes, flyttades eller ändrades och vem som gjorde ändringen. Håll historiken separat från ändringshistoriken för appversioner och definiera lagringstid och integritet innan den byggs.

## Refaktoringsförslag

Refaktorera efter ansvar och testbarhet, inte enbart efter filstorlek. Behåll befintliga Pinia- och komponentgränssnitt så långt det går.

### A. Dela upp taskStore i domän, dataåtkomst och urval

[taskStore.ts](src/stores/taskStore.ts) blandar Firestore-anrop, mocklagring, normalisering, optimistiska uppdateringar, rollback, påminnelser, delsteg, relationer och vyurval.

- Börja med att flytta rena urval och sorteringsberäkningar till testbara domänfunktioner.
- Samla dokumentserialisering och -normalisering så create, update, undo och import inte tappar olika fält.
- Separera Firestore- och mockpersistens från Pinia-store:n utan att skapa ett generellt repository-lager innan fler användningsfall motiverar det.
- Mät Firestore-läsningar: `fetchAllSteps` gör en separat läsning per uppgift. Ladda delsteg vid behov eller inför en begränsad strategi innan stora listor blir långsamma och dyra.

### B. Dela upp HomeView efter arbetsflöde

[HomeView.vue](src/views/HomeView.vue) hanterar route-synkronisering, responsiva paneler, smarta vyer, planerad gruppering, sortering, dialoger, tangentbordshändelser och många task-/liståtgärder.

- Flytta route ↔ store-synkronisering och panelernas URL-state till en fokuserad composable.
- Extrahera planerad gruppering och listverktygsfält endast där de har en tydlig fristående kontraktsyta.
- Håll användarhändelser och felåterkoppling nära vyerna; undvik en stor generell event-composable.

### C. Extrahera sammanhållna delar ur TaskDetailsPanel

[TaskDetailsPanel.vue](src/components/TaskDetailsPanel.vue) kombinerar titel/anteckning, delsteg, påminnelser, datum, taggar, externa länkar och relaterade uppgifter.

- Överväg separata delar för delsteg, planering/påminnelser och uppgiftslänkar.
- Behåll ett tydligt event-kontrakt mot föräldern och testa varje del via synligt beteende.
- Flytta validering och import av delsteg till en återanvändbar parser om fler importflöden behöver samma format.

### D. Gör import/export till en testbar domänmodul

Säkerhetskopior har nu formatversion, migrering, validering och serialisering i [taskBackup.ts](src/utils/taskBackup.ts), frikopplat från Vue. Valideringen av den separata uppgiftsimporten ligger fortfarande i [SettingsView.vue](src/views/SettingsView.vue); flytta även den först om fler importflöden behöver dela samma kontrakt.

### E. Dela upp settings efter ansvar

Settings-vyn hanterar profil, taggnamn, notiser, lokala inställningar, uppdatering av appen och dataimport/export. Extrahera kohesiva formulär eller composables först när de har egna tillstånds- och felgränser; undvik en komponent per liten inställning.

### F. Samordna klientens och Functions påminnelsekontrakt

Påminnelsetyper och normalisering finns på både klient- och Functions-sidan. Definiera ett litet gemensamt, Firebase-oberoende schema/valideringskontrakt eller kontraktstester som säkerställer att båda sidor tolkar äldre och nya påminnelseformat likadant.

### G. Slutför och gör lokaliseringen verifierbar

Koppla `useI18n` till UI:t och inställningarna, eller ta bort den oanvända ordboken om språkval inte ska stödjas. Lägg till test som verifierar att alla översättningsnycklar finns för samtliga språk och att valt språk består efter omladdning.

### H. Gör lint-valideringen icke-muterande

`npm run lint` kör ESLint med `--fix`. Separera kontroll och autofix, exempelvis ett rent `lint`-kommando för CI och ett uttryckligt `lint:fix` för utveckling. En validering ska rapportera problem, inte ändra arbetskopian.

### I. Rensa små rester efter användningskontroll

`src/stores/counter.ts` saknar produktionsreferenser och `src/stores/auth.ts` används parallellt med direkta importer av `authStore.ts`. Ta bort oanvänd scaffold och välj en konsekvent importväg efter att tester och externa entry points kontrollerats.

## Rekommenderad ordning

1. Klart i 1.17.0: skydda återställning/ångra mot dataförlust och verifiera round-trip samt att ogiltiga importer inte ger sidoeffekter.
2. Gör översättningar och dokumenterade språkval konsekventa.
3. Förbättra sökning med delsteg och sparade filter.
4. Lägg till återkommande uppgifter och tydlig daglig överföring.
5. Bygg snabbregistrering, mallar och massåtgärder efter att task- och backup-kontrakten är stabila.
6. Dela upp store/vyer inkrementellt med regressionstester; behandla samarbete som ett eget arkitekturprojekt.

Varje större användarflöde ska ha relevanta unit- och E2E-tester. Firestore-regler, användarisolering, importåterställning och offline-cache ska dessutom verifieras separat med Firebase Emulator Suite; mock-auth-tester kan inte bevisa dessa egenskaper.
