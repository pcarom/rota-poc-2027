# Diseño Técnico

## Visión General

El sistema es un monorepo pequeño con:

- `backend/`: API NestJS, motor de planificación, resolución de festivos y persistencia en MySQL 8.4
- `frontend/`: Interfaz Angular para grupos de médicos, generación de rota, visualización de calendario y flujos de sustitución
- `docker-compose.yml`: MySQL local más contenedores de backend y frontend

## Arquitectura en Tiempo de Ejecución

```text
Frontend Angular  <->  API NestJS (/api/v1)  <->  MySQL
                                |
                                +-> API de Festivos (date.nager.at)
```

## Diseño del Backend

### Elecciones de Framework

- NestJS 11 sobre Fastify para una capa HTTP ligera
- TypeORM para entidades y migraciones
- `class-validator` y `class-transformer` para validación de solicitudes
- Servicios TypeScript puros para la lógica de planificación y estadísticas

### Límites de Módulos

- `config`: sirve configuración en tiempo de ejecución al frontend
- `holidays`: resuelve y cachea datos de festivos por ciudad
- `rota`: generar, leer, listar y reemplazar asignaciones de rota
- `teams`: equipos (nombre y lista de médicos); cada cuadrante pertenece a un equipo
- `scheduling`: reglas de planificación puras y estadísticas
- `database`: opciones de TypeORM y migraciones
- `health`: endpoint de liveness

### Contrato de API

- `GET /health` devuelve `{ status: "ok" }`
- `GET /api/v1/config` devuelve la ciudad configurada
- `GET /api/v1/holidays/:year` devuelve los festivos cacheados u obtenidos para la ciudad configurada. Aquí `year` es el **año natural** (también en `POST` y `DELETE`); los festivos del periodo de un cuadrante son los de `year` desde el 1 de febrero más los de `year + 1` hasta el 31 de enero (`getPeriodHolidays`, `holidays.service.ts`, con el mismo tipo de retorno que `getHolidays`)
- `GET /api/v1/teams` lista los equipos por orden de creación: `[{ id, name, doctors, shift_config }]`, donde cada médico es `{ id, name, department, rota_type, vacations }` (`vacations` es siempre una lista `{ start, end }[]` de fechas ISO `AAAA-MM-DD`, ambas incluidas, vacía si no hay) y `shift_config` es la configuración de horarios del equipo (todas las respuestas de equipo la incluyen). Siempre hay al menos uno: si la tabla está vacía, el backend crea el «Equipo principal» al arrancar
- `POST /api/v1/teams` crea un equipo `{ name }` sin médicos (201); `PATCH /api/v1/teams/:teamId` lo renombra. El nombre se recorta, no puede estar vacío ni superar 100 caracteres y es único (400 «Ya existe un equipo llamado «…».»)
- `PUT /api/v1/teams/:teamId/doctors` sustituye la lista de médicos `{ doctors: [...] }` (no vacía, `rota_type` AC o AP, ids sin repetir). Cada médico admite `vacations?: { start, end }[]` (ausente equivale a `[]`): las fechas deben tener formato `AAAA-MM-DD` (DTO `VacationRangeDto`), existir y no terminar antes de empezar, y el backend las normaliza antes de guardar (ordena y fusiona los periodos solapados o contiguos). 400 en español: «la fecha de inicio de las vacaciones debe tener el formato AAAA-MM-DD» (y la de fin), «las vacaciones del profesional deben ser una lista», «Las vacaciones de {nombre} tienen una fecha que no existe: {fecha}.» y «Las vacaciones de {nombre} terminan antes de empezar: {inicio} – {fin}.». No toca los cuadrantes ya generados: guardan su propio grupo (`rotas.pool`) y sus turnos, aunque caigan en vacaciones nuevas
- `PUT /api/v1/teams/:teamId/shift-config` sustituye la configuración de horarios del equipo; el cuerpo es la `ShiftConfig` completa, un objeto con las seis categorías (`weekday`, `friday`, `saturday`, `sunday`, `holiday`, `special_holiday`), cada una `{ guardia: { start, end }, refuerzo: { start, end }, refuerzos }` con horas en punto `HH:00` y `refuerzos` 1 o 2. Responde el `TeamResponse` actualizado. 400 en español si falta una categoría, una hora no es `HH:00`, `refuerzos` no es 1 o 2 o un refuerzo no termina después de empezar el mismo día. Sólo se aplica a los periodos desde el 2027-2028 y al generar: los cuadrantes ya generados conservan sus horas
- `DELETE /api/v1/teams/:teamId` borra el equipo con todos sus cuadrantes (204); el último equipo no se puede borrar (400). Un equipo inexistente responde 404 «No se ha encontrado el equipo N.»
- **Equipo de los cuadrantes**: todas las rutas `/rota` admiten `?team_id=` (y `team_id` en el cuerpo de `generate`). Si se omite se usa el equipo principal (el de menor id), así que los clientes anteriores a los equipos siguen funcionando. Un `team_id` no numérico responde 400 «el equipo debe ser un número entero». `RotaResponse` incluye `team_id`
- **`doctor_order`** (en toda `RotaResponse`: `generate`, las consultas, `replace` y `add`) son los ids de los médicos del grupo en el orden con que se generó el cuadrante, el de la petición, es decir, el que mostraba la interfaz (`rotas.pool`, vía `RotaResponseMapper`; el backend siempre lo devuelve). La interfaz no lo usa para ordenar la lista: muestra siempre el orden guardado de la lista del equipo, que se cambia arrastrando las tarjetas (`DoctorPoolService.moveDoctor`)
- `POST /api/v1/rota/generate` genera y persiste **los dos cuadrantes del periodo** del equipo (del 1 de febrero de `year` al 31 de enero siguiente) en una transacción. Cuerpo `{ year, ac_pool, ap_pool, team_id? }`; carga los festivos de los años naturales `year` y `year + 1` (y los del periodo anterior si lo continúa); si no puede, 502 «No se han podido obtener los festivos del periodo {etiqueta}: …»; responde `[RotaResponse AC, RotaResponse AP]`, cada uno con sus `warnings`. Un médico presente en los dos grupos responde 400. Las vacaciones se leen de la lista del equipo (`TeamsService.doctorsOf`) por id de cada médico de `ac_pool` y `ap_pool`; el cuerpo no las lleva y los `pool` enviados pueden traer sólo `{ id, name, department }`. Si a un día le faltan profesionales por vacaciones, el turno queda sin cubrir y el cuadrante lleva un aviso en `warnings` (ver `docs/ALGORITHM.md`, «Vacaciones»); un día sin ninguna plaza cubierta no tiene filas, así que `schedule` puede omitir esa fecha. Ya no existe el parámetro `strategy`: sólo hay un método de asignación (la rueda única) y un `strategy` enviado por un cliente antiguo se ignora en silencio (el `ValidationPipe` global descarta las propiedades desconocidas), sin 400. Los cuadrantes guardados con los métodos retirados `wheels` o `balanced` se siguen leyendo y devuelven `strategy: 'wheels'` o `'balanced'`. La respuesta (`RotaResponse`) incluye `strategy` (`'single-wheel'` en todo cuadrante nuevo), igual que `GET /rota/:year/:rotaType` y `GET /rota/:year`; sustituir o añadir un médico no la cambia. Cada médico de `schedule[].doctors` lleva `role` (`guardia`, `refuerzo` o `guardia_ac`: la guardia AC que cubre un AP por vacaciones del AC al que le tocaba, que vive en el cuadrante AP con el horario de la guardia) y las horas e inicio/fin reales de esa asignación (`duration_hours`, `shift_start`, `shift_end`, mismo formato que los del día; en una guardia coinciden con el horario del día, en un refuerzo son los suyos propios); en las estadísticas, `shifts_refuerzo` cuenta sus turnos de refuerzo y `guardia_hours` (incluye la cobertura `guardia_ac`) y `refuerzo_hours` desglosan `total_hours` en horas de guardia y de refuerzo (`guardia_hours + refuerzo_hours === total_hours` siempre)
- **Periodo del cuadrante**: en todas las rutas `/rota` (y en `rotas.year` y en las respuestas), `year` es el año en que **empieza** el periodo, que va del 1 de febrero de `year` al 31 de enero de `year + 1`, ambos incluidos (`backend/src/common/period.ts`: `PERIOD_START_MONTH`, `periodBounds`, `periodOf`, `isInPeriod`, `periodLabel`; el frontend tiene una copia con las mismas firmas). `schedule` recorre esos días en orden. Los mensajes citan el periodo con `periodLabel` («periodo 2027-2028»). `monthly_hours` conserva sus claves de mes natural `1`..`12`, que no se repiten dentro de un periodo. Sin retrocompatibilidad con cuadrantes de enero a diciembre: ni migración ni columnas nuevas
- `GET /api/v1/rota/:year/:rotaType` devuelve una rota almacenada, opcionalmente filtrada por `doctor_id`; 404 «No se ha encontrado ningún cuadrante {tipo} para el periodo {etiqueta}». Antes asegura en caché los festivos de los dos años naturales del periodo, `year` y `year + 1` (502 «No se han podido obtener los festivos de {año natural}: …»)
- `GET /api/v1/rota/:year` devuelve todas las rotas de un periodo; también asegura los festivos de `year` y `year + 1`, y sin cuadrantes responde 404 «No se ha encontrado ningún cuadrante para el periodo {etiqueta}»
- `GET /api/v1/rota/:year/export` descarga un libro de Excel del equipo (`cuadrante-guardias-<etiqueta>.xlsx`, p. ej. `cuadrante-guardias-2027-2028.xlsx`; la interfaz lo guarda como `cuadrante-guardias-<equipo>-<etiqueta>.xlsx`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`), con una hoja por grupo (AC/AP) para las que tienen cuadrante y, para el conjunto, las que no distinguen grupo. En este orden: `Cuadrante` (una fila por día, del 1 de febrero al 31 de enero, AC y AP combinados; la guardia AC cubierta por un AP va en la columna de guardia AC como «{nombre} (AP)» y no en la AP); `Horarios` (un turno distinto por fila, agrupando guardias, guardias AC cubiertas por AP («Guardia AC») y refuerzos de AC y AP por papel, horario y horas reales, con los turnos y horas de cada grupo); `Totales` (un bloque por grupo con guardias, refuerzos y horas por médico, más la fila `Total AC + AP` si existen los dos cuadrantes); `Estadísticas AC` / `Estadísticas AP` (con `Horas guardia` y `Horas refuerzo` antes de `Horas totales`, y una columna por mes de febrero a enero); `Días AC` / `Días AP` (una fila por asignación, con semana, mes, papel y horas); `Semanas AC` / `Semanas AP` (una fila por médico y semana del periodo, de lunes a domingo, recortada al periodo: la semana 1 es la que contiene el 1 de febrero, `getPeriodWeeks` y `getPeriodWeekNumber` en `common/date.utils.ts`; todos los médicos del grupo en todas las semanas, con ceros si no trabajan); `Meses AC` / `Meses AP` (igual por mes, de febrero a enero). Todas las horas de estas hojas vienen de las horas e inicio/fin reales guardados en cada asignación (`schedule[].doctors[].duration_hours/shift_start/shift_end`), no recalculadas, y cuentan el día en que empieza el turno aunque termine al día siguiente; ninguna hoja usa fórmulas de Excel. Devuelve 404 en español si el periodo no tiene cuadrantes. Exporta sólo datos persistidos: no consulta la API externa de festivos. Se declara antes de `:year/:rotaType` para que `export` no se interprete como tipo de rota
- `DELETE /api/v1/rota/:year` borra en una transacción los cuadrantes AC y AP del periodo con sus médicos y asignaciones (también las sustituciones y adiciones manuales) y responde 204 sin cuerpo. Los festivos, también los manuales, se conservan. Devuelve 404 en español («No se ha encontrado ningún cuadrante para el periodo {etiqueta}») si el periodo no tiene cuadrantes. En la interfaz lo lanza el botón «Borrar cuadrantes» de la cabecera, tras un diálogo de confirmación
- `PATCH /api/v1/rota/:year/:rotaType/replace` intercambia una sola asignación; cuerpo `{ date, old_doctor_id, new_doctor_id, old_rota_type? }`. Una `date` fuera del periodo de `year` responde 400 «La fecha {AAAA-MM-DD} está fuera del periodo del cuadrante ({etiqueta}).» antes de cualquier otra comprobación. Si el médico entrante está de vacaciones ese día responde 400 «El profesional {nombre} está de vacaciones el {AAAA-MM-DD}.» (sólo se comprueba si el médico está en la lista del equipo). Con `old_rota_type` del otro grupo sólo se admite un refuerzo (si no, 400; para la cobertura `guardia_ac` el mensaje es «… cubre la guardia AC el {fecha}.»). En ese caso la fila sale del cuadrante de origen y entra como refuerzo, con su propio horario de refuerzo, en el de `:rotaType`, que es el que se devuelve. Sustituir dentro del cuadrante AP una cobertura `guardia_ac` por otro AP conserva el papel
- `POST /api/v1/rota/:year/:rotaType/add` añade un médico como refuerzo de un día (en AC y en AP) sin quitar a los ya asignados; cuerpo `{ date, doctor_id }`, responde 200 con la rota completa; una `date` fuera del periodo responde 400 «La fecha {AAAA-MM-DD} está fuera del periodo del cuadrante ({etiqueta}).»; si el médico está de vacaciones ese día responde 400 «El profesional {nombre} está de vacaciones el {AAAA-MM-DD}.» (sólo se comprueba si está en la lista del equipo; una guardia sin cubrir no se puede rellenar así, pues sólo se añaden refuerzos y debe existir ya una guardia ese día; en un día con la guardia AC cubierta por un AP la guardia existe, en el cuadrante AP como `guardia_ac`, y el refuerzo AC se añade con el tipo de día de esa fila). La fila nueva copia el tipo de día y usa el horario de refuerzo del día (`refuerzoShiftDetails`, `scheduling/shifts.ts`, con los festivos del año natural de la fecha: en enero, los de `year + 1`; hasta el periodo 2026-2027: 7h L-S, 12h festivo; desde el 2027-2028: el de la configuración del equipo del cuadrante, por defecto 7h L-V y 12h sábado/domingo/festivo); es una corrección manual sin validar día de descanso ni `doctors_per_day`

## Diseño de Persistencia

El backend almacena cinco tablas:

- `teams` (`name` único, `doctors` JSON, `shift_config` JSON NOT NULL con la `ShiftConfig` del equipo). Cada elemento de `doctors` es `{ id, name, department, rota_type, vacations? }`, con `vacations` una lista `{ start, end }` de fechas ISO ordenada y sin solapes ni periodos contiguos (la normaliza `normaliseVacations`, `scheduling/vacations.ts`); no hay tabla ni migración para las vacaciones, y un equipo guardado antes de ellas, sin el campo, equivale a `[]`
- `rotas` (único por `team_id, year, rota_type`; `year` es el año de inicio del periodo)
- `rota_doctors`
- `rota_assignments`
- `holidays`

Las migraciones residen en `backend/src/database/migrations/` y se ejecutan mediante la CLI de TypeORM.

Particularidades de MySQL 8.4:

- **Colación `utf8mb4_0900_as_cs`**: la de por defecto (`utf8mb4_0900_ai_ci`) no distingue mayúsculas ni acentos, y `a1`/`A1` chocarían en las claves únicas de `doctor_id` y `city`. Se fija en el servidor (`docker-compose.yml`) y en cada `CREATE TABLE`.
- **`generated_at`** es `DATETIME(3)` y se guarda en UTC (`timezone: 'Z'` en el driver); las columnas `DATE` llegan como cadenas `AAAA-MM-DD` (`dateStrings: ['DATE']`). **`pool`** es `JSON`. **`rotas.strategy`** es `VARCHAR(20) NOT NULL` e indica el método de asignación usado. La migración 006 la creó con `DEFAULT 'balanced'` (las rotas anteriores quedaron como `balanced`) y la 009 cambia el valor por defecto a `single-wheel` al retirar ese método, sin tocar las filas existentes. La columna se conserva como registro histórico: cada cuadrante nuevo se guarda con `single-wheel` (`ASSIGNMENT_METHOD`) y los antiguos conservan `wheels` o `balanced`; no hay migración.
- **Migración 010 (`shift_config`)**: añade `teams.shift_config` y rellena los equipos existentes con una copia literal de los valores por defecto (`DEFAULT_SHIFT_CONFIG`, 2027 tal como regía), antes de dejarla `NOT NULL`; todo equipo nuevo parte de `structuredClone(DEFAULT_SHIFT_CONFIG)`. El `down` la elimina.
- **Migración 008 (equipos)**: crea `teams` con el «Equipo principal» (sin médicos: el cliente le carga `assets/doctors.json` la primera vez), añade `rotas.team_id` asignando las rotas existentes a ese equipo y cambia la clave única `uq_rotas_year_rota_type` por `uq_rotas_team_year_rota_type`. El `down` conserva sólo los cuadrantes del equipo principal.
- **DDL no transaccional**: cada sentencia DDL hace commit implícito, así que una migración fallida puede dejar el esquema a medias. Por eso las migraciones son idempotentes y comprueban el estado con `src/database/migration-helpers.ts`.
- **Orden real de ejecución**: la migración 004 tiene el timestamp en segundos y TypeORM la ordena la primera; en una base vacía el orden es 004, 001, 002, 003, 005. Ni el timestamp ni los nombres se tocan.
- Las FK se declaran a nivel de tabla (MySQL ignora `REFERENCES` en línea) y, como InnoDB exige un índice que empiece por `rota_id` para la FK de `rota_assignments`, los índices nuevos se crean antes de borrar los viejos.

## Diseño del Algoritmo de Planificación

El algoritmo de rota se mantiene deliberadamente fuera de los decoradores NestJS y las preocupaciones de transporte.

- La clasificación de días se deriva de los domingos más la caché de festivos. El `DayInfo` resultante representa la duración de la **guardia del día**, común a AC y AP en todos los periodos. `classifyPeriod(year, festivos, config)` (`holidays.service.ts`) clasifica los días del periodo, del 1 de febrero de `year` al 31 de enero siguiente.
- `doctorsPerDay` vale siempre 1. La cobertura diaria la fija `refuerzosForDay(day, previousDay, config)`: 1 refuerzo, o 2 en un festivo cuyo día anterior también es festivo (fijo) o cuando la configuración del equipo lo dice para la categoría del día (desde el periodo 2027-2028; por defecto sólo el festivo especial; en los periodos anteriores, el festivo especial de sanidad). El 1 de enero sigue al 31 de diciembre del mismo periodo, festivo especial, y lleva siempre 2. AC tiene 1 guardia/día; AP, 1 guardia + los refuerzos que no haya reservado un AC.
- AC y AP se generan juntos (`generateRotas`): AC (con `vacationGuardiaGap`: si el AC del puntero de la rueda de guardias está de vacaciones, la guardia queda como hueco), después los refuerzos AC por déficit mensual (`planAcRefuerzos`) y por último AP, que cubre los huecos AC con filas `guardia_ac`. `scheduling/shifts.ts` separa la duración de la **guardia** (`guardiaShiftDetails`, común a AC y AP en todos los años) de la del **refuerzo** (`refuerzoShiftDetails`, el de AP y el que cubre un AC, que nunca comparte horario con la guardia del día), ambas con la firma `(day: ShiftDay, config: ShiftConfig)` (`usesShifts2027(date)` marca el corte **por periodo**: `periodOf(fecha) >= SHIFTS_2027_FROM_YEAR`, así que todo el periodo 2026-2027, también enero de 2027, usa el horario antiguo). Hasta el periodo 2026-2027 ignoran `config`: la guardia dura 17h laborable, 18h sábado y 23h festivo, y el refuerzo 7h en laborable/sábado y 12h en festivo. Desde el periodo 2027-2028 las horas salen de `config[dayCategory(day)]` (`scheduling/shift-config.ts`; categorías `weekday`, `friday`, `saturday`, `sunday`, `holiday`, `special_holiday`, primera que aplique en el orden festivo especial, festivo, sábado, domingo, viernes, lunes a jueves) y `shiftFromRange` las deriva del inicio y el fin; los valores por defecto (`DEFAULT_SHIFT_CONFIG`, ver [ALGORITHM.md](./ALGORITHM.md)) son 7h de refuerzo de lunes a viernes y 12h en sábado, domingo o festivo. La configuración la guarda cada equipo (`teams.shift_config`); `RotaService` la carga con `TeamsService.shiftConfigOf` y la pasa a `classifyPeriod`, `classifyDay` y `generateRotas`. Las horas se persisten en `RotaAssignmentEntity.durationHours`; el papel va en `RotaAssignmentEntity.role` (`varchar(20)`: `guardia`, `refuerzo` o `guardia_ac`, sin migración). El refuerzo AC se guarda en el cuadrante AC con su propio horario de refuerzo.
- `holidays.is_special` marca los festivos especiales de sanidad (24, 25 y 31 dic, 1 y 6 ene). `HolidaysService` los añade siempre al obtener los festivos de un año natural (también en cachés anteriores a la regla) y no deja eliminarlos. Los cinco de un periodo caen dentro de él (24, 25 y 31 dic de Y; 1 y 6 ene de Y+1). La migración 007 añade `rota_assignments.role` (las filas AP existentes pasan a `refuerzo`) y `holidays.is_special`.
- **Vacaciones** (`scheduling/vacations.ts`): `RotaService.generate` pasa a `generateRotas` un `VacationDays` (`vacationDaysForPeriod(doctorsOf(equipo), year)`: id → fechas ISO del periodo, recortadas a `periodBounds(year)`) como último parámetro opcional (`vacations`, por defecto vacío, que reproduce el comportamiento anterior), y de ahí llega a `assignRota`, `planAcRefuerzos` y `AssignmentInput.vacations`. Es una restricción dura de las ruedas (también en el descanso blando) y de los refuerzos AC; el salto no genera deuda. La guardia AC de un AC de vacaciones no pasa al siguiente AC: `assignRota` de AC recibe `leaveGuardiaGaps` (activa `vacationGuardiaGap` en `assignSingleWheel`) y devuelve los `guardiaGaps`; `generateRotas` los pasa a `assignRota` de AP (`acGuardiaGapByDay`), cuya rueda de guardias llena ese día dos plazas (guardia AP y `guardia_ac`) antes de los refuerzos, y las coberturas que AP no puede hacer vuelven como `uncoveredGaps` al aviso de `finalizeRota` de AC. Los turnos que no se pueden cubrir se devuelven en un aviso y cuentan para la capacidad del periodo de `finalizeRota` (también las horas de las guardias AC que cubre AP); los objetivos de horas no se prorratean.
- En el segundo festivo consecutivo AP se persisten **dos filas** para la misma fecha, con distinto `doctor_id`.
- Las estadísticas se recalculan a partir de las asignaciones persistidas para garantizar la consistencia de la respuesta.

Consulta [ALGORITHM.md](./ALGORITHM.md) para el conjunto de reglas detallado.

### Método de asignación (patrón Strategy)

`generateRotas(year, grupoAC, grupoAP, días, shiftConfig, dayBeforePeriod?, previousPeriod?, vacations?)` (`días` es `classifyPeriod(year, …)`; `dayBeforePeriod` es el 31 de enero de `year`, clasificado con los festivos de `year`, y decide si el 1 de febrero es un segundo festivo consecutivo; `previousPeriod` es un `PreviousPeriod`, definido en `scheduling/continuation.ts`: los días del periodo Y-1, `classifyPeriod(Y-1, festivos del periodo Y-1)`, y, por tipo, el grupo persistido y los turnos del cuadrante anterior, `PreviousPeriodRota`; `RotaService.loadPreviousPeriodRotas` lo carga de la base de datos, del cuadrante guardado como `year - 1`, y, si lo hay, cada rueda arranca donde acabó el periodo anterior, vía `AssignmentInput.continuation`; el grupo se recorre siempre en el orden recibido, sin barajar) conserva todo lo común (duraciones efectivas, `refuerzosForDay`, refuerzos AC, viabilidad, estadísticas y avisos) y delega sólo la selección en `assignSingleWheel` (`backend/src/scheduling/single-wheel.ts`): `assignSingleWheel({ pool, days, requiredByDay, refuerzosByDay?, continuation?, vacations? }, { breakWeeklyResonance?, breakLapResonance?, vacationGuardiaGap? }) => DoctorInput[][]` (la opción `vacationGuardiaGap`, por defecto `false`, sólo la usa el grupo AC), donde cada día devuelve primero las guardias y después los refuerzos (en AP, `requiredByDay` suma además la plaza de cobertura de los días con hueco AC, justo tras la guardia). `continuation?: WheelContinuation` (`scheduling/continuation.ts`) trae el arranque de la rueda única de guardias (`guardia`), de las ruedas de refuerzo de AP (`refuerzo`; vacío en AC) y los médicos que trabajaron el último día del periodo anterior (31 de enero) y descansan el primero (1 de febrero) (`restingOnFirstDay`); ausente si no hay cuadrante del periodo anterior del mismo tipo con algún médico en común, y entonces las ruedas arrancan por defecto. Es el único método: una única rueda de guardias para todos los días y ruedas por tipo de día sólo para los refuerzos. `wheels` y `balanced` están retiradas. `DayInfo.publicHoliday` distingue un festivo oficial de un domingo, que comparten `dayType: 'holiday'`; `DayInfo.specialHoliday` marca los festivos especiales.

## Integración con el Frontend

El frontend Angular llama al backend a través de `/api/v1/*` y espera:

- campos de respuesta estables en snake_case
- cargas de rota AC y AP separadas
- un único flujo de sustitución de asignaciones
- la ciudad configurada a través de `/api/v1/config`
- los equipos a través de `/api/v1/teams`; el equipo activo (`TeamsService.selectedTeamId`, recordado en `localStorage`) se manda como `team_id` en todas las llamadas de cuadrantes
- **Periodo**: `frontend/src/app/core/utils/period.ts` copia las firmas de `backend/src/common/period.ts`. El selector es un `<select>` «Periodo:» con los periodos de 2020-2021 a 2100-2101 (valor = año de inicio); la señal `selectedYear` conserva su nombre y es el `year` de la API, por defecto `periodOf(hoy)`. El calendario recorre de febrero de Y a enero de Y+1 (navegación por índice 0..11 del periodo; cada mes con su año natural, «Enero 2028»; mes inicial el actual si cae en el periodo, si no febrero). Los festivos se cargan de los años naturales Y e Y+1 con `/holidays/:year`, se juntan y se filtran al periodo; marcar y desmarcar usan el año natural de la fecha

### Equipos y lista de médicos

- `TeamSelectorComponent` (`features/teams/`) se proyecta en la cabecera de `DoctorPoolComponent` (`<ng-content select="[poolHeader]">`): desplegable del equipo y diálogos de crear, renombrar, borrar y «Horarios» (`ShiftConfigDialogComponent`, `shift-config-dialog.component.ts`: tabla con una fila por categoría de día, con inicio, fin y horas de guardia y refuerzo y el número de refuerzos; el refuerzo debe acabar el mismo día, tras empezar, o «Guardar» queda deshabilitado; guarda con `TeamsService.updateShiftConfig`). Emite `teamSelected` y `App.onTeamSelected` carga la lista y los cuadrantes del equipo.
- **Vacaciones.** `Doctor.vacations?: VacationRange[]` (`core/models/doctor.model.ts`) viaja en la lista del equipo; las utilidades de `core/utils/vacations.ts` (`vacationDaysInPeriod(ranges, year)`, `daysToRanges`, `isOnVacation`, `formatRange`, `mergeUploadedVacations`) las convierten entre periodos y días. `DoctorPoolService.setVacations` guarda las de un profesional (sólo los días del periodo mostrado, de febrero de Y a enero de Y+1; conserva los días fuera de él) y `setDayVacations(date, until | null, doctorIds)` las del menú contextual de un día; las dos persisten con `PUT /teams/:id/doctors`. Los pools que se envían a `generate` se recortan a `{ id, name, department }`. `VacationsDialogComponent` (`features/doctor-pool/`, «Vacaciones del profesional», con los meses de febrero de Y a enero de Y+1 y, si no hay ninguna, «Sin vacaciones en el periodo {etiqueta}.») se abre desde un botón con icono de calendario e insignia «N d» en cada tarjeta; `DayVacationsDialogComponent` (`shared/`, «Vacaciones del {fecha}») desde la opción «Vacaciones…» del menú contextual. `App` calcula `absentByDate` (fecha → ausentes) y lo pasa por calendario, vista de mes y `DayCellComponent`, que muestra «Ausentes: …», marca como `conflict` la píldora de quien está asignado en un día de vacaciones («De vacaciones este día») y, en la vista de día, la sección «De vacaciones». Los conflictos sólo se marcan y avisan: no se toca el cuadrante.
- `DoctorPoolService.loadTeam` muestra la lista del equipo; si está vacía, carga `assets/doctors.json` y la guarda con `PUT /teams/:id/doctors`. Añadir un médico y cargar un fichero también guardan la lista.
- «Cargar lista» lee el fichero en el navegador con `parseDoctorFile` (`core/parsers/doctor-file.parser.ts`): JSON o CSV, columnas en español o inglés sin distinguir tildes ni mayúsculas, ids generados (`doc-NNN`) si faltan. El formato completo, con los nombres de columna admitidos y los mensajes de error, está en [`samples/README.md`](./samples/README.md). Los errores llegan como notificación y no se envía nada; si es válido, `App` pide confirmación antes del `PUT`. Las vacaciones de la lista nueva las trae el fichero (no tiene columna para ellas): `mergeUploadedVacations` conserva las del profesional actual sólo si coinciden `id` **y** nombre, y la confirmación avisa de cuántos profesionales pierden las suyas.

### Renderizado del calendario

- **Sección AC** muestra el médico AC del día.
- La celda tiene tres bloques: **AC** (guardia AC), **AP** (guardia AP) y **REFUERZO**, con cada refuerzo prefijado `R:` (pseudo-elemento `::before`); el bloque es naranja y cada refuerzo lleva el color de su grupo (verde AP, azul AC, que además lleva el sufijo `(AC)`). Un festivo especial lleva la clase `day-holiday-special` (estrella y borde morado), y su menú contextual no permite desmarcarlo.

## Desarrollo Local

### Backend

```bash
cd backend
npm install
npm run migration:run
npm run start:dev
```

### Frontend

```bash
cd frontend
npm install
npx ng serve --port 4200 --proxy-config src/proxy.conf.json
```

### Docker

```bash
docker compose up --build
```

## Estrategia de Pruebas

- `backend`: pruebas unitarias y e2e con Jest
- `frontend`: pruebas de componentes y servicios con Angular CLI
- La suite e2e del backend usa `sql.js` y respuestas simuladas de la API de festivos para validar el contrato HTTP público
