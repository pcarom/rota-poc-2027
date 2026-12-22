# CLAUDE.md

## Idioma

A partir de ahora, toda la comunicación, documentación y comentarios de código nuevos deben escribirse en **español**.

## Descripción del Proyecto

Aplicación de Asignación de Guardias Médicas — una PoC para la planificación automatizada de guardias para médicos en hospitales españoles. Monorepo con un backend NestJS y un frontend Angular 19+.

La interfaz habla de **profesionales** (médicos o enfermeros); el código, la API y la base de datos conservan `doctor` por compatibilidad.

## Estructura del Repositorio

- `backend/` — NestJS 11 / TypeScript / TypeORM / MySQL
- `frontend/` — Angular 19+ / TypeScript / Angular CDK
- `docs/` — PRD, Diseño Técnico, Referencia de Backend, Guía de Implementación
- `docker-compose.yml` — Stack completo (db, backend, frontend)

## Comandos Rápidos

### Backend

```bash
cd backend
npm install
npm test
npm run build
npm run start:dev
npm run migration:run
```

### Frontend

```bash
cd frontend
npx ng test --watch=false       # ejecutar los 350 tests del frontend
npx ng build                    # build de producción
npx ng serve --port 4200 --proxy-config src/proxy.conf.json  # servidor de desarrollo
```

### Docker

```bash
docker compose up --build       # stack completo
docker compose up db            # solo MySQL (para desarrollo local del backend)
```

## Arquitectura

- **API Backend** en `/api/v1`: config, equipos, CRUD de rota, festivos, health. **Equipos** (`/teams`): cada equipo tiene nombre, su lista de médicos y sus propios cuadrantes; las rutas `/rota` llevan `?team_id=` (o `team_id` en el cuerpo de `generate`) y, si se omite, usan el equipo principal (el más antiguo). El último equipo no se puede borrar. Cada equipo guarda su configuración de horarios en `teams.shift_config` (JSON), que viaja como `shift_config` en todas las respuestas de equipo y se cambia entera con `PUT /teams/:teamId/shift-config`: por cada categoría de día, `{ ac, ap, refuerzos }`, listas de 0 a 3 turnos `{ start, end }` (`MAX_SHIFTS_PER_ROLE`), con al menos un turno en todo el equipo. Un equipo guardado con la forma antigua (`{ guardia, refuerzo, refuerzos: 1 | 2 }`) se convierte al leerlo (`normaliseShiftConfig`), sin migración. Cada médico de `teams.doctors` lleva `vacations: [{ start, end }]` (fechas ISO, ambas incluidas; sin tabla ni migración): `PUT /teams/:teamId/doctors` las valida y normaliza (ordena y fusiona solapados o contiguos) y toda respuesta de equipo las devuelve (`[]` si no hay). `POST /rota/generate` genera **AC y AP a la vez** (`{ year, ac_pool, ap_pool, team_id? }` → `[AC, AP]`; ya no hay parámetro `strategy`: si un cliente antiguo lo envía, se ignora) y `DELETE /rota/:year` los borra juntos (botón «Borrar cuadrantes» de la cabecera; conserva los festivos). **Periodo**: cada cuadrante cubre del 1 de febrero de `year` al 31 de enero de `year + 1`, ambos incluidos (`backend/src/common/period.ts`: `PERIOD_START_MONTH`, `periodBounds`, `periodOf`, `isInPeriod`, `periodLabel`; copia con las mismas firmas en `frontend/src/app/core/utils/period.ts`); en las rutas `/rota`, las respuestas y `rotas.year`, `year` es el año de inicio y los mensajes y la interfaz lo muestran como «2027-2028» («No se ha encontrado ningún cuadrante para el periodo 2035-2036»); `/holidays/:year` sigue siendo el año natural y los festivos de un periodo son los de `year` desde el 1 de febrero más los de `year + 1` hasta el 31 de enero (`getPeriodHolidays` en `holidays.service.ts`; generar y `GET /rota/:year` cargan los dos años); `monthly_hours` conserva claves de mes natural `1`..`12`; añadir o sustituir con una fecha fuera del periodo responde 400 «La fecha {fecha} está fuera del periodo del cuadrante ({etiqueta}).»; el Excel se llama `cuadrante-guardias-{etiqueta}.xlsx` (en la interfaz, `cuadrante-guardias-{equipo}-{etiqueta}.xlsx`), con semanas desde el 1 de febrero (`getPeriodWeeks`, `getPeriodWeekNumber`) y meses de febrero a enero. Sin retrocompatibilidad con cuadrantes de enero a diciembre: ni migración ni columnas nuevas
- **Base de datos**: MySQL 8.4 con 5 tablas — teams, rotas, rota_doctors, rota_assignments, holidays
- **Frontend**: Componentes standalone de Angular con estado basado en signals. El selector «Periodo:» es un `<select>` de 2020-2021 a 2100-2101 (valor = año de inicio; la señal `selectedYear` conserva su nombre y es el `year` de la API; por defecto `periodOf(hoy)`); el calendario va de febrero de Y a enero de Y+1 (cada mes con su año natural, «Enero 2028»; mes inicial el actual si cae en el periodo, si no febrero) y los festivos se cargan de los años naturales Y e Y+1, filtrados al periodo. El desplegable de equipo (`features/teams/team-selector.component.ts`) va encima de la lista de médicos; «Cargar lista» sustituye la lista del equipo por un fichero JSON o CSV (`core/parsers/doctor-file.parser.ts`); el botón «Horarios» abre el cronograma de horarios del equipo (`features/teams/shift-config-dialog.component.ts`, con un `shift-timeline-day.component.ts` por tipo de día y la lógica pura en `core/utils/shift-timeline.ts`): cada guardia AC, guardia AP y refuerzo (de 0 a 3 por papel y día) es una barra sobre dos días que se arrastra, se estira o se ajusta con el teclado y el inspector; «Copiar a…», «Volver a lo habitual» (`DEFAULT_SHIFT_CONFIG` en `core/models/team.model.ts`) e «Importar de otro equipo…» (copia puntual al borrador, sin guardar); con cambios sin guardar, cerrar pide confirmación; cada tarjeta de profesional tiene un botón de calendario (insignia «N d») que abre «Vacaciones del profesional» (`features/doctor-pool/vacations-dialog.component.ts`), el diálogo muestra los meses del periodo (con «Sin vacaciones en el periodo {etiqueta}.» si no hay ninguna), el calendario muestra «Ausentes: …» y marca los turnos en conflicto («De vacaciones este día»), y la opción «Vacaciones…» del menú contextual de un día abre `shared/day-vacations-dialog.component.ts`; las utilidades están en `core/utils/vacations.ts` (`vacationDaysInPeriod`) y «Cargar lista» conserva las vacaciones sólo si coinciden `id` y nombre
- **Algoritmo**: un único método de asignación, la **rueda única** (`single-wheel`, en `backend/src/scheduling/single-wheel.ts`): todas las guardias, sea laborable, sábado, domingo, festivo o festivo especial, recorren una sola rueda; los refuerzos usan cuatro ruedas por tipo de día (laborables, sábados, domingos y festivos), con punteros iniciales escalonados 0/⌊N/4⌋/⌊2N/4⌋/⌊3N/4⌋ desplazados ⌊N/2⌋, «saltar y conservar turno» y deuda contada; si los refuerzos configurados de una semana completa son múltiplo del grupo (con uno al día, 5 médicos), un salto sin deuda cada lunes de semana completa en la rueda de refuerzos de laborables rompe la resonancia semanal; con exactamente una guardia del grupo cada día, la rueda de guardias gira un puesto sin deuda en cada vuelta si el grupo es múltiplo de 7, para que nadie quede fijo en un día de la semana; con cualquier otra dotación, `assignRota` prueba una lista fija de giros (`GUARDIA_TURNS`) y se queda con el de menor `assignmentUnevenness` (diferencia de horas totales, más quedar fijo en un día de la semana o con el mismo compañero), y las ruedas de refuerzos con 2 o más en todas sus categorías giran un puesto en cada vuelta exacta. `assignSingleWheel` devuelve por día `{ guardias, refuerzos }` (`DaySlots`), una posición por plaza y `undefined` en las que quedan sin cubrir. Las antiguas `wheels` (cuatro ruedas de guardia por tipo de día) y `balanced` están retiradas: la API ya no tiene parámetro `strategy` (si se envía, se ignora), los cuadrantes antiguos conservan su valor en `rotas.strategy` (`ASSIGNMENT_METHOD` guarda `'single-wheel'` en los nuevos) y la interfaz muestra bajo el botón de generar «Generado con: Ruedas (retirado)» o «Generado con: Equilibrado (retirado)» sólo para ellos. Además, en `backend/src/scheduling/assignment.service.ts`: `generateRotas` recorre cada grupo en el orden recibido en la petición (el que muestra la interfaz al generar; sin aleatoriedad, determinista); si el equipo ya tiene el cuadrante del periodo anterior (`year - 1`) del mismo tipo con algún médico en común, lo continúa (`scheduling/continuation.ts`, `PreviousPeriod`; `RotaService.loadPreviousPeriodRotas`; parámetro `previousPeriod` de `generateRotas`): sin reordenar el grupo, cada rueda arranca tras el último médico que la usó en `rota_assignments` (si se fue, el siguiente superviviente según el orden persistido de ese periodo), quien trabajó el 31 de enero descansa el 1 de febrero, y sin arrastrar deudas ni la fase de la corrección de resonancia; es automático, sin parámetro de API. Los días salen de `classifyPeriod(year, festivos)`, sin horario, con los festivos del periodo más los de todo el año natural `year`, para que `consecutiveHoliday` (festivo tras otro festivo) vea el 31 de enero anterior. Después genera AC, reserva los refuerzos AC por déficit mensual (`planAcRefuerzos`, que recorre los meses de febrero a enero y toma la plaza libre más larga del día) y después AP; `doctorsPerDay` es el máximo de guardias propias del grupo en un día (1 por defecto), y hay día de descanso. Guardias y refuerzos recorren ruedas separadas. La única fuente de los turnos de un día es `dayShifts(day, config)` (`scheduling/shifts.ts`), que devuelve `{ ac, ap, refuerzos }`, una entrada con su horario por plaza: desde el periodo 2027-2028 (`SHIFTS_2027_FROM_YEAR`, con `usesShifts2027` marcando el corte por periodo: `periodOf(fecha) >= SHIFTS_2027_FROM_YEAR`, así que enero de 2027 aún usa los horarios antiguos), los de la `ShiftConfig` del equipo (`scheduling/shift-config.ts`, valores por defecto en `DEFAULT_SHIFT_CONFIG`) para la `dayCategory` del día (ver «Reglas de Negocio» 5); antes, el régimen histórico: 1 guardia igual en AC y AP y 1 refuerzo, o 2 en festivos especiales y en el segundo de dos festivos consecutivos. Si los turnos cubiertos de un papel y día duran distinto, el más largo va al elegido con menos horas acumuladas en ese papel (`assignShifts`); las filas se guardan en el orden de elección. Las **vacaciones** (`scheduling/vacations.ts`: `normaliseVacations`, `vacationDaysForPeriod`, `isOnVacation`) las lee `RotaService.generate` de la lista del equipo por id y llegan como último parámetro opcional `vacations` a `generateRotas`, `assignRota`, `planAcRefuerzos` y `AssignmentInput.vacations`: restricción dura en las ruedas de guardia y de refuerzo (también en el descanso blando) y en los refuerzos AC, **sin deuda** al saltar (las deudas previas por descanso se conservan); si hay menos disponibles que plazas se cubre primero la guardia y el resto queda sin cubrir con aviso «Queda/Quedan … sin cubrir porque no hay profesionales disponibles por vacaciones: …» (esos turnos cuentan en la capacidad del periodo de `finalizeRota`); los objetivos de horas no se prorratean. **Modo hueco y cobertura AP**: la rueda de guardias del grupo AC usa `vacationGuardiaGap` (opción de `assignSingleWheel`, sólo AC): si, tras cobrar las deudas libres, el AC del puntero está de vacaciones, el puntero avanza sin deuda y esa guardia AC queda como hueco (los demás AC conservan sus fechas; con varias guardias AC se decide plaza a plaza); `generateRotas` pasa las guardias AC sin cubrir, con su horario, a `assignRota` de AP (`acGuardiaGapsByDay`), cuya rueda de guardias llena ese día las guardias AP (`guardia`) y después una cobertura por hueco (`guardia_ac`, `ShiftRole = 'guardia' | 'refuerzo' | 'guardia_ac'`, sin migración: `rota_assignments.role` es `varchar(20)`), con el horario y las horas de la guardia que cubre, que cuentan como horas de guardia del AP (425h) y gastan su turno AP. Prioridad guardia AP > cobertura > refuerzos; el mínimo del grupo AP no cuenta la cobertura; una cobertura que AP no puede hacer es un turno AC sin cubrir con aviso; `finalizeRota` de AC cuenta las horas de los huecos en la capacidad. En la continuación entre periodos, la rueda de guardias AP cuenta las filas `guardia_ac` y la AC avanza además un puesto por cada guardia AC configurada en los días finales sin guardia AC (un día sin guardias AC configuradas no es un hueco). Los festivos especiales de sanidad están en `backend/src/common/sanidad-holidays.ts`.

## Configuración Principal

Variables de entorno (backend). Sin Docker, `cp backend/.env.example backend/.env` deja los mismos valores que `docker-compose.yml` (con `localhost` como host de MySQL); la aplicación (`ConfigModule`) y el CLI de migraciones (`src/database/data-source.ts`) leen ese fichero:
- `DATABASE_URL` — Cadena de conexión a MySQL
- `HOLIDAY_API_URL` — API de festivos española (por defecto: date.nager.at)
- `CITY` — Ciudad del hospital (por defecto: Alicante, festivos de la Comunitat Valenciana `ES-VC`; `docker-compose.yml` también la fija a Alicante), determina la resolución de festivos y la visualización en la interfaz

## Convenciones de Código

### Backend (NestJS/TypeScript)
- Mantener la capa HTTP delgada: los controladores delegan en servicios
- La validación de DTOs reside en `src/**/dto/` y es aplicada por el `ValidationPipe` global
- La persistencia usa entidades TypeORM y migraciones en `src/database/`
- La lógica de planificación permanece en `src/scheduling/`, no en los controladores
- Las pruebas usan Jest; la cobertura e2e se ejecuta contra `sql.js` más `fetch` simulado

### Frontend (Angular/TypeScript)
- Componentes standalone de Angular 19+ — sin NgModules
- Gestión de estado basada en signals (no sujetos RxJS para el estado de componentes)
- Test runner vitest (no Jasmine/Karma) — NO usar `fail()`, usar `throw new Error()`
- `provideHttpClient()` + `provideHttpClientTesting()` para tests de servicios
- Los tests de componentes usan `TestBed.configureTestingModule()`
- SCSS para estilos, inline en los componentes

## Pruebas

- Backend: `npm test` — cobertura unitaria y e2e con Jest desde `backend/test/` (406 tests actualmente)
- Frontend: `vitest` — 350 tests cubriendo servicios, componentes y la integración del app shell
- Todos los criterios de aceptación del PRD tienen casos de prueba correspondientes (ver docs/IMPLEMENTATION.md sección 4.4)
- Las pruebas deben escribirse ANTES de la implementación (enfoque ATDD)

## Integración Continua

Tres workflows de GitHub Actions en `.github/workflows/`:

- **`ci-backend.yml`** – en cada PR y en cada push a `main` que toquen `backend/**` o el propio workflow, y a mano. Backend (Node 24, como su Dockerfile): `npm ci`, `npm test`, `npm run build`. Los e2e van contra `sql.js` con `fetch` simulado, así que no necesita MySQL ni red.
- **`ci-frontend.yml`** – igual, con `frontend/**` o el propio workflow. Frontend (Node 22, como su Dockerfile): `npm ci`, `npx ng test --watch=false`, `npx ng build`.
- Una PR que sólo toca documentación (`docs/`, `*.md`, visualizaciones) no lanza ninguna de las dos. Si algún día se exigen estos checks en la protección de `main`, hay que cambiar los filtros `paths` por un filtro por job (un workflow filtrado por `paths` que no se lanza deja el check requerido pendiente para siempre).
- **`pages.yml`** — publica sólo `docs/visualizations/` en GitHub Pages en cada push a `main` que la toque (copia todos los `*.html`: la raíz del sitio abre `ruedas.html` y `dotacion.html` cuelga de ella; requiere Settings → Pages → Source: «GitHub Actions»). El sitio es público aunque el repositorio sea privado.

Una PR no se mezcla con la CI en rojo. La CI **no** sustituye a la verificación visual: no levanta el stack ni abre el navegador. Si cambian las versiones de Node de los Dockerfiles, actualizar también `ci-backend.yml` o `ci-frontend.yml`.

## Pull Requests

- Las PRs van a `pcarom/rota-poc-2027` (remoto `origin`): `gh pr create -R pcarom/rota-poc-2027 …`. El repositorio por defecto de `gh` en este checkout es `alex952/rota-poc` (remoto `upstream`), que ya no es el destino.
- **Siempre que se pueda, PRs apiladas.** Si un cambio depende de otro que aún no está en `main`, no se junta todo en una PR grande: cada rama sale de la anterior, cada PR tiene como base la rama de la anterior y se enlazan en un stack de GitHub con la extensión `gh stack` (github/gh-stack; no existe `gh pr stack`). Así cada PR se revisa sola y se mezclan de abajo arriba (`gh stack merge`, atómico).
- `gh stack` no tiene `-R` y resuelve incluso las URLs completas contra el repositorio por defecto de `gh`, así que siempre con `GH_REPO`: `GH_REPO=pcarom/rota-poc-2027 gh stack link <PR de abajo> <PR de arriba>`.
- Los cambios independientes entre sí van en PRs separadas contra `main`, no en un stack.

## Verificación Visual (obligatoria antes del commit)

Las builds y los tests no ven la aplicación. Un cambio puede compilar, pasar los
756 tests y aun así llegar roto al usuario: texto desbordado, una cadena que
ningún test comprueba, un mensaje que la librería genera en inglés. Por eso, todo
cambio que toque algo visible para el usuario —frontend, o mensajes del backend,
que llegan literalmente a la interfaz vía `extractErrorMessage` en
`frontend/src/app/core/http-error.ts`— se revisa **en el navegador, con el stack levantado**,
antes de commitear.

Esta etapa va **después del simplify pass y antes del commit**. Si el cambio es
puramente interno (algoritmo, persistencia, refactor sin efecto visible), se
omite y se dice explícitamente en el informe por qué no aplica.

### 1. Levantar el stack

```bash
docker compose up --build -d
```

Frontend en `http://localhost:4200`, backend en `http://localhost:8000`, MySQL
en `3306`. La ciudad es `Alicante`. La lista de médicos de cada equipo se guarda
en la base de datos; `frontend/src/assets/doctors.json` es sólo la lista inicial
de un equipo sin médicos (p. ej. el «Equipo principal» recién migrado).

Espera a que respondan antes de abrir el navegador (`db` tiene healthcheck, el
backend no):

```bash
for i in $(seq 1 30); do curl -sf http://localhost:8000/api/v1/config >/dev/null && curl -sf http://localhost:4200 >/dev/null && { echo listo; break; }; sleep 1; done
```

Ojo: el endpoint de health **no** cuelga de `/api/v1`. Para comprobar que el
backend vive, usa `/api/v1/config`, que devuelve `{"city":"Alicante"}`.

### 2. Revisar en el navegador

Abre `http://localhost:4200` con las herramientas de navegador y recorre las
pantallas, haciendo captura de cada una:

1. **Carga inicial sin cuadrante** — cabecera, banner de aviso, grupo de profesionales, calendario vacío
2. **Generar** los cuadrantes (un único botón para AC y AP) — notificación de éxito, calendario poblado con bloques AC / AP / REFUERZO, prefijo `R:` en los refuerzos, `(AC)` en los que cubre un AC y `(AP)` en una guardia AC cubierta por un AP; festivos especiales con estrella
3. **Panel de estadísticas** — por profesional, fila «Guardias» | «Refuerzos» | «Total» y fila «Objetivo» | mes actual | «Desviación»; en el resumen, «Horas de guardia», «Horas de refuerzo» y «Horas totales»; insignias Lab/Sáb/Fest
4. **Diálogos** — confirmación de regeneración, añadir profesional al grupo, añadir o sustituir profesional (al soltar un profesional sobre un día)
   y, en el desplegable de equipo, nuevo equipo, renombrar (con un nombre repetido), borrar equipo y **Horarios** (arrastrar y estirar barras, teclado, «Copiar a…», «Importar de otro equipo…», un refuerzo que termine antes de empezar, un día sin guardia, descartar cambios y guardar una configuración válida)
   - **Cargar lista** con un fichero CSV o JSON válido (confirmación) y con uno inválido (error en español); cambiar de equipo y comprobar que lista y cuadrantes son los suyos
5. **Menú contextual** (clic derecho en un día) — marcar/desmarcar festivo y su notificación; opción «Vacaciones…» y su diálogo «Vacaciones del {fecha}» (casillas AC / AP, «Hasta (opcional)», «Vacaciones actualizadas.»)
6. **Vista de día** (clic en una celda) — cabecera con la fecha larga en español y, si hay ausentes, la sección «De vacaciones»
7. **Vacaciones** – la ficha «Vacaciones del profesional» desde el botón de calendario de una tarjeta (clic, Mayús + clic, «Periodos», «Quitar», insignia «N d», conflicto con turnos ya asignados y su notificación); «Ausentes: …» en las celdas del calendario y la píldora de conflicto «De vacaciones este día»; regenerar con vacaciones (con un grupo entero ausente, el aviso de turnos sin cubrir; con un AC de vacaciones el día que le toca la guardia, su cobertura con «(AP)» en el bloque AC); y «Cargar lista» con profesionales que pierden las vacaciones (la confirmación lo dice)

Qué se está buscando, más allá de que "se vea bien":

- Texto cortado, desbordado o que rompe su contenedor. El español es un 15-25 %
  más largo que el inglés: los botones y las etiquetas de una sola línea son lo
  primero que revienta.
- Tildes y `ñ` mal renderizadas, incluso en mayúsculas (`DESVIACIÓN`, `PROFESIONALES`).
- Texto que no cuadra con el resto: tuteo donde el resto usa usted, un término
  fuera del glosario, una cadena que cita el nombre de un botón que ya cambió.
- Cadenas que ningún test cubre. Son las que sobreviven a un refactor sin que
  nadie se entere.

### 3. Provocar los errores, no sólo el camino feliz

Los mensajes de error son la mitad del texto que ve el usuario y casi nunca se
ven al pulsar por la interfaz. Fuérzalos contra la API:

```bash
curl -s -X POST http://localhost:8000/api/v1/holidays/2026 -H 'Content-Type: application/json' -d '{"date":"08-09-2026"}'
curl -s -X POST http://localhost:8000/api/v1/rota/generate -H 'Content-Type: application/json' -d '{"year":"x","ac_pool":"no","ap_pool":"no"}'
curl -s -X DELETE http://localhost:8000/api/v1/holidays/2026/2026-12-24
curl -s 'http://localhost:8000/api/v1/rota/2035?rota_type=AC'
```

Revisa la respuesta entera, no sólo el primer mensaje. **Los decoradores de
class-validator sin opción `message` generan su texto por defecto en inglés**
(`"name must be a string"`, `"pool must be an array"`): no son literales del
código, así que no aparecen en ninguna búsqueda por el repositorio y sólo se ven
así.

### 4. Trampas conocidas

- **Tras tocar el frontend**, la imagen hay que reconstruirla; el contenedor no
  recarga en caliente: `docker compose up -d --build frontend`.
- **El navegador cachea `assets/doctors.json`.** Si cambias los datos semilla y
  la interfaz sigue mostrando los viejos, es caché, no un fallo del build.
  Confírmalo con `curl -s http://localhost:4200/assets/doctors.json` y fuerza la
  recarga.
- **Para iterar**, reconstruir la imagen en cada cambio es lento. Levanta sólo
  los servicios de datos y sirve el frontend en local:
  `docker compose up -d db backend` y
  `npx ng serve --port 4200 --proxy-config src/proxy.conf.json`.
  La comprobación **final**, la que cierra la etapa, va contra el stack Docker
  completo.

### 5. Cerrar

```bash
docker compose down
```

En el informe final, di qué pantallas revisaste y qué encontraste. Si la etapa
descubrió algo, arréglalo y vuelve a pasarla: no se commitea con un hallazgo
visual abierto.

## Reglas de Negocio (Críticas)

Estas reglas son aplicadas por el algoritmo y verificadas por las pruebas:
1. AC y AP tienen **grupos de médicos separados** — un médico pertenece a un solo grupo (en los dos grupos → 400). Los dos cuadrantes se generan **juntos con una sola acción**, porque los refuerzos que hace un AC se descuentan de los de AP.
2. Un médico de guardia o refuerzo el día D está **libre el D+1** dentro de su grupo y nunca hace guardia y refuerzo el mismo día (día de descanso — restricción blanda para grupos pequeños). El refuerzo de un AC va a propósito el día anterior a su guardia.
3. Límites de horas: **mínimo 135h/mes y 1.620h por periodo AC**, **máximo 425h por periodo AP** por médico — **restricción blanda**: si algún médico no cumple (AC por debajo, AP por encima), el cuadrante se genera igualmente con un aviso (`warnings`) y las estadísticas muestran la desviación. Si un AC no llega a 135h en un mes, hace **refuerzos el día anterior a sus guardias de ese mes**, tantos como necesite y donde haya hueco; si no hay hueco, aviso «No hay hueco para más refuerzos …».
4. **Cobertura diaria por tipo de día**: hasta el periodo 2026-2027, y por defecto desde el 2027-2028, **1 guardia AC, 1 guardia AP y 1 refuerzo** (de AP, salvo los que cubre un AC), o **2 refuerzos** en el segundo de dos festivos consecutivos (los domingos cuentan como festivo) y en los **festivos especiales de sanidad** (24, 25 y 31 dic, 1 y 6 ene: se añaden siempre a los festivos de cada año natural, `special: true`, no se pueden desmarcar, y los cinco caen en el mismo periodo). Desde el periodo 2027-2028 el equipo configura **de 0 a 3 guardias AC, guardias AP y refuerzos** para cada categoría de día, también para el segundo festivo consecutivo. `doctors_per_day` es el máximo de guardias propias del grupo en un día. El tamaño mínimo de cada grupo es el doble de los turnos propios del día más cargado. La adición manual (`POST /rota/:year/:rotaType/add`, sin validaciones de reglas) añade un refuerzo, en AC y en AP, con el horario de la primera plaza de refuerzo configurada que ese día no cubra ya nadie de AC o de AP (con todas cubiertas, la primera; sin refuerzos configurados, el de por defecto de la categoría; `refuerzoShiftToAdd`). La sustitución (`PATCH /rota/:year/:rotaType/replace`) cambia al médico conservando el papel; con `old_rota_type` del otro grupo sólo admite un refuerzo, que sale de ese cuadrante y entra como refuerzo, con el mismo horario, en el del médico entrante. Si el pool AC excede la capacidad de cobertura del periodo («El grupo … es demasiado grande …») o el pool AP es tan pequeño que superaría el máximo de 425h («El grupo … es demasiado pequeño …»), el cuadrante se genera con ese aviso en lugar de fallar. `InfeasiblePoolError` queda sólo para grupos demasiado pequeños. Excepciones por vacaciones (regla 9): la guardia AC de un AC de vacaciones la cubre un AP (`guardia_ac`, en el cuadrante AP), y los turnos que nadie del grupo puede cubrir quedan sin cubrir, con aviso. La sustitución de esa cobertura por un AC se rechaza (400 «… cubre la guardia AC el {fecha}.»); por otro AP sí, también arrastrando en la pestaña AP (el diálogo ofrece «Sustituir a {nombre} en la guardia AC» y conserva el papel `guardia_ac`).
5. **Duraciones por turno** (`dayShifts(day, config)` en `scheduling/shifts.ts`): cada guardia y cada refuerzo lleva su propio horario; hasta el periodo 2026-2027, y por defecto desde el 2027-2028, la guardia es la misma para AC y AP. Los regímenes van por periodo. Hasta el periodo 2026-2027 (también en enero de 2027) se ignora `config`; desde el 2027-2028 las horas salen de la `ShiftConfig` del equipo (`teams.shift_config`, editable con el botón «Horarios»), derivadas del inicio y el fin (`shiftFromRange`; si el fin no es posterior al inicio la guardia acaba al día siguiente y inicio igual a fin son 24h; el refuerzo debe acabar el mismo día):
   - **Hasta el periodo 2026-2027**: guardia (AC y AP) 17h laborable, 18h sábado, 23h festivo (15:00 → 08:00+1 / 09:00+1, festivo 09:00 → 08:00+1); refuerzo 7h L-Sábado (15:00–22:00), 12h festivo (10:00–22:00).
   - **Desde el periodo 2027-2028** (`SHIFTS_2027_FROM_YEAR`), **valores por defecto** (`DEFAULT_SHIFT_CONFIG`), que cada equipo puede cambiar: guardia (AC y AP) 17h lunes a jueves (15:00 → 08:00+1), 18h viernes (15:00 → 09:00+1), 24h sábado no festivo (09:00 → 09:00+1), 23h domingo, festivo (también en sábado) y festivo especial (09:00 → 08:00+1); refuerzo 7h lunes a viernes (15:00–22:00), 12h sábado, domingo, festivo y festivo especial (10:00–22:00); refuerzos por día: 1, salvo 2 en festivo especial y en el segundo festivo consecutivo, que tiene los horarios del festivo.
   - Hasta el periodo 2026-2027 los festivos especiales son festivo a todos los efectos; desde el 2027-2028 tienen su propia categoría de configuración (`special_holiday`), igual que el segundo festivo consecutivo (`consecutive_holiday`), con los mismos horarios que el festivo por defecto.
   - Los límites de horas (135h/mes y 1.620h por periodo AC, 425h por periodo AP) no dependen de la configuración.
   - Sin migración de datos: un cuadrante generado antes de un cambio de horario conserva sus horas hasta que se regenera.
6. Festivo > Sábado > Laborable para la clasificación de tipo de día (estadísticas y regla del segundo festivo). Para elegir horario desde el periodo 2027-2028 la categoría de día (`dayCategory`) es la primera que aplique: festivo especial > segundo festivo consecutivo (festivo o domingo tras otro festivo o domingo) > festivo (también en sábado o domingo) > sábado > domingo > viernes > lunes a jueves.
7. Las asignaciones deben tener máxima variación de grupo y ser equitativas (el orden de la lista recibida, con el arranque de las ruedas continuado del periodo anterior cuando lo hay, y las ruedas evitan el bloqueo de grupo; con turnos de distinta duración el mismo día, el más largo va a quien menos horas acumula en ese papel)
8. **UI**: cada día muestra los bloques AC, AP y REFUERZO; los refuerzos van prefijados con `R:` y el que cubre un AC lleva el sufijo `(AC)`; la guardia AC que cubre un AP va en el bloque AC con el sufijo `(AP)` y el `title` «Guardia AC cubierta por un profesional AP» (no en el bloque AP). El `title` de cada profesional incluye además el horario de su turno («10:00–16:00 · 6 h»), que la vista de día muestra como texto; el diálogo de sustitución ofrece todas las guardias y refuerzos del día, cada uno con su horario.
9. **Vacaciones por profesional**: nadie hace guardia ni refuerzo (tampoco un refuerzo AC por horas mensuales) en sus días de vacaciones; es una restricción **dura**, también en el descanso blando, y saltarlo **no genera deuda**. Si al AC al que le toca una guardia está de vacaciones, la rueda AC no pasa el turno al siguiente AC: avanza sin deuda (modo hueco) y esa guardia AC, con su horario, la cubre el siguiente AP de la rueda de guardias AP (`guardia_ac`, cuenta como horas de guardia del AP); si AP no puede, queda sin cubrir con aviso. Si un día no hay disponibles para todas las plazas, se cubre primero la guardia y el resto queda sin cubrir con aviso, sin error. Los objetivos de horas **no se prorratean**. La adición y la sustitución manuales de un profesional en un día de sus vacaciones responden 400 «El profesional {nombre} está de vacaciones el {fecha}.». Una guardia sin cubrir no se puede rellenar a mano (la adición sólo añade refuerzos y exige guardia si el grupo tiene alguna configurada ese día; en un día cubierto por AP existe en el cuadrante AP); un refuerzo sí. Marcar vacaciones sobre turnos ya asignados no cambia el cuadrante: se marcan como conflicto y se avisa.
10. **Periodo de febrero a enero**: cada cuadrante cubre del 1 de febrero de Y al 31 de enero de Y+1 (12 meses, sin solaparse; 365 o 366 días) y `year` es el año de inicio. Los horarios de 2027 se aplican por periodo, los límites de horas son por periodo y la continuación es entre periodos (quien trabajó el 31 de enero de Y descansa el 1 de febrero de Y). Una fecha fuera del periodo en la adición o la sustitución manuales responde 400; una de enero de Y+1 dentro del periodo usa los festivos de Y+1. Sin retrocompatibilidad con cuadrantes de enero a diciembre.

## Documentación

- `docs/PRD.md` — Requisitos de producto con todos los criterios de aceptación
- `docs/TECHNICAL_DESIGN.md` — Contratos de API, esquema de BD, diseño del algoritmo
- `docs/BACKEND_ARCHITECTURE_REFERENCE.md` — Módulos NestJS y estructura de persistencia
- `docs/IMPLEMENTATION.md` — Guía para desarrolladores, jerarquía de componentes, estrategia de pruebas
- `docs/ALGORITHM.md` — Diseño del algoritmo de asignación, restricciones y compromisos
- `docs/visualizations/ruedas.html` — Visualización interactiva de la rueda única (`#rueda-unica`; un `#ruedas` antiguo cae en la misma vista). Simula el periodo 2027-2028 (del 1 de febrero de 2027 al 31 de enero de 2028). Escenarios «AC · 4 profesionales», «AC · 7 profesionales», «AP · 8 profesionales» y «AC y AP · vacaciones» (AC 5, AP 8, ambos grupos juntos, con un editor de vacaciones y sin refuerzos AC por déficit): este último muestra el modo hueco, la cobertura AP y su evento en el calendario («(AP)» en el bloque AC). HTML autocontenido, sólo con la configuración por defecto (una guardia por grupo y día); si cambia `single-wheel.ts` (o el reparto de la cobertura en `assignment.service.ts`), actualizar también su copia de la lógica (`simulate`). Se publica en GitHub Pages con `.github/workflows/pages.yml` (ver «Integración Continua»)
- `docs/visualizations/dotacion.html` – Calculadora de dotación: número de profesionales AC/AP y horas por tipo de día → horas medias AC/mes y AP por periodo frente a 135 h y 425 h, y barrido del número de AC; periodos «2026-2027» y «2027-2028» (el 2026-2027 con el horario histórico en todo el periodo, también enero de 2027). Con las entradas «Vacaciones por profesional AC (días)» y «Vacaciones por profesional AP (días)» (por defecto 0; supuesto: un bloque seguido por profesional, inicios repartidos de forma uniforme por el periodo) y los resultados «Guardias AC cubiertas por AP» y «Turnos sin cubrir». HTML autocontenido; su bloque «Motor» copia, para una guardia por grupo y día, `assignSingleWheel` (con el modo hueco y la cobertura AP, sin los giros de las ruedas con varias plazas), los refuerzos de `dayShifts` y `planAcRefuerzos`, y calcula la categoría de día en `buildDays` (no hay función `dayCategory`; es la lógica de `dayCategory` de `shift-config.ts`): si cambian, actualizarlo. Tiene además el apartado «PAS Aaiun y PAS Alicante Sur» (`#posibilidades-pas`), que compara por centro las posibilidades «3 de guardia» y «3 de guardia + 1 refuerzo» con datos estáticos del periodo 2027-2028 (constante `POSIBILIDADES`, generada con el motor real): no depende de los controles ni del bloque «Motor» y hay que regenerarla si cambia el algoritmo

## Exclusiones del Alcance PoC

Sin autenticación, sin multi-ciudad, sin deshacer, sin diseño móvil, sin despliegue continuo ni en producción (sí hay CI de build y tests y la publicación de las visualizaciones en GitHub Pages). Ver docs/PRD.md sección 4 para la lista completa.
