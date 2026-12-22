# Algoritmo de Asignación

**Fuente:** [`backend/src/scheduling/assignment.service.ts`](../backend/src/scheduling/assignment.service.ts)

El algoritmo de planificación genera de una vez los dos cuadrantes de un **periodo**, **AC y AP**, con grupos de médicos separados (`generateRotas`). Un periodo va del **1 de febrero de Y al 31 de enero de Y+1**, ambos incluidos (`backend/src/common/period.ts`; `year` es el año de inicio, 365 o 366 días según caiga en él un 29 de febrero), de modo que los cinco festivos especiales de Navidad (24, 25 y 31 dic de Y; 1 y 6 ene de Y+1) quedan en el mismo cuadrante. Cada día tiene:

- **Guardias AC** (grupo AC) y **guardias AP** (grupo AP): hasta el periodo 2026-2027, una de cada grupo con el mismo horario; desde el periodo 2027-2028 (`SHIFTS_2027_FROM_YEAR`, aplicado por periodo), de 0 a 3 de cada grupo, cada una con su horario, según la configuración de horarios del equipo (`teams.shift_config`) por categoría de día. Por defecto, una de cada grupo con el mismo horario.
- **Refuerzos**: hasta el periodo 2026-2027, 1, o 2 en un festivo precedido de otro festivo o en un festivo especial de sanidad (24, 25 y 31 dic, 1 y 6 ene); desde el 2027-2028, de 0 a 3 según la configuración de la categoría del día, cada uno con su horario (por defecto, los mismos que antes). Los cubre el grupo AP, salvo los que necesita un AC para llegar a sus horas del mes.

La única fuente de qué turnos tiene cada día y con qué horario es `dayShifts(día, config)` (`scheduling/shifts.ts`), que devuelve tres listas con una entrada por plaza: `{ ac, ap, refuerzos }`.

Esta cobertura tiene una excepción: los **días de vacaciones** de cada profesional (`teams.doctors[].vacations`, ver «Vacaciones» en «Mecánica de las ruedas»). Nadie sale en sus días de vacaciones; si en un día no queda nadie disponible para todas las plazas, las que faltan quedan **sin cubrir** y el cuadrante lleva un aviso. Cuando al AC al que le toca una guardia está de vacaciones, la rueda AC no pasa el turno al siguiente AC: esa guardia AC la cubre un AP (**cobertura AP**, ver «Modo hueco y cobertura AP»).

Para **AC**, cada médico debe llegar a **135h cada mes** (1.620h por periodo). Para **AP**, cada médico tiene un **máximo de 425h por periodo**; con la guardia AP tan larga como la de AC, el aviso blando existente (paso 5) salta con pools realistas (ver el ejemplo del grupo real de 17 más abajo). Hasta el periodo 2026-2027 (también en enero de 2027), la guardia (AC y AP) dura 17h laborable, 18h sábado y 23h festivo, y el refuerzo 7h (15:00–22:00) de lunes a sábado y 12h (10:00–22:00) en festivo; desde el periodo 2027-2028, la guardia y el refuerzo tienen horas propias y distintas por tipo de día (ver «Tipos de Día y Duraciones»).

---

## Visión General

```
generar_rotas(año_inicio, grupo_AC, grupo_AP, clasificaciones_días):
  0. Clasificar los días del periodo (classifyPeriod) con los festivos de Y (todo el año natural)
     y los de Y+1 hasta el 31 de enero; leer las vacaciones del equipo (vacationDaysForPeriod):
     fechas ISO de cada profesional en el periodo
  1. AC: asignar las guardias AC de cada día con la rueda única (nadie sale de vacaciones);
     si al AC del puntero le toca un día de vacaciones, esa guardia queda como hueco para AP (`vacationGuardiaGap`)
  2. Refuerzos AC (planAcRefuerzos): para cada mes, de febrero a enero, y cada AC por debajo de 135h,
     reservar refuerzos el día anterior a sus guardias de ese mes hasta llegar a 135h, cada vez la plaza
     libre más larga del día
     (nunca en un día de vacaciones del profesional)
  3. AP: asignar cada día las guardias AP + 1 cobertura (`guardia_ac`) por cada guardia AC sin cubrir
     + los refuerzos del día que no haya reservado un AC,
     con la rueda única: primero las guardias, luego las coberturas y después los refuerzos,
     sin repetir médico y respetando el día de descanso (ver más abajo)
  4. Comprobar límites de horas (mínimo AC, máximo AP; si no se cumplen, aviso en `warnings`; no bloquea)
     y avisar de los turnos sin cubrir por vacaciones, si los hay (también los huecos AC que AP no ha podido cubrir)
  5. Devolver los dos calendarios con estadísticas
```

`generateRota(año, tipo, …)` sigue disponible para un solo grupo sin interacción con el otro (AC sólo con sus guardias, AP con sus guardias y todos los refuerzos); se usa en análisis y pruebas.

---

## Paso a Paso

### 1. Calcular objetivos por médico

- **AP:** cada médico mantiene el tope plano de `425h` por periodo (**máximo**)
- **AC:** cada médico mantiene el objetivo plano de `1.620h` por periodo (135h/mes × 12); el mínimo mensual de 135h se completa con refuerzos (paso 3)

`buildTargetHours(rotaType, pool)` asigna el mismo objetivo a todos los médicos del pool según el tipo de rota; no hay objetivos personalizados por médico.

### 2. Cobertura diaria

La cobertura la fija el tipo de día y no crece con el tamaño del pool. `dayShifts(día, config)` devuelve las plazas de cada papel:

- **Hasta el periodo 2026-2027** la configuración se ignora: 1 guardia AC, 1 guardia AP y 1 refuerzo, o 2 refuerzos en un festivo especial de sanidad (`DayInfo.specialHoliday`) y en un festivo cuyo día anterior también es festivo (`DayInfo.consecutiveHoliday`).
- **Desde el periodo 2027-2028** salen de `config[dayCategory(día)]` de la `ShiftConfig` del equipo: `ac`, `ap` y `refuerzos`, listas de 0 a 3 turnos (`MAX_SHIFTS_PER_ROLE`), cada uno con su horario. Por defecto hay 1 guardia de cada grupo y 1 refuerzo, o 2 refuerzos en «Festivo especial» y en «Segundo festivo consecutivo». Este último es una categoría como las demás: el equipo puede cambiar sus turnos. Un día que es las dos cosas (25 dic, 1 ene) usa la de festivo especial.

Los domingos cuentan como festivo. `classifyDay(fecha, festivos)` calcula `consecutiveHoliday` mirando el día anterior: domingo, festivo especial o incluido en `festivos`. Para que el 1 de febrero vea un 31 de enero festivo, que es del periodo anterior, `RotaService` clasifica con los festivos del periodo más los de todo el año natural Y.

Los festivos especiales (`backend/src/common/sanidad-holidays.ts`) son festivo a todos los efectos aunque la API no los traiga: `classifyDay` los marca como `holiday` con `publicHoliday` y `specialHoliday`.

El `minPool` es el doble (por el descanso) del pico de plazas propias del grupo en un día, guardias más refuerzos, sin contar las coberturas: por defecto, 2 en AC (1 × 2) y 6 en AP (guardia + 2 refuerzos, × 2). Los refuerzos ya reservados para un AC no cuentan en AP. `doctors_per_day` es el máximo de guardias propias del grupo en un día (1 por defecto).

Si el pool AC es demasiado grande para que cada profesional llegue a su mínimo con esa cobertura, el algoritmo **no falla**: genera el cuadrante y añade a `warnings` un aviso ("El grupo de N profesionales es demasiado grande para AC: el objetivo de Xh supera la capacidad anual de cobertura de Yh. K profesionales quedan por debajo del mínimo de Mh; faltan Zh en total."). En AP ocurre al revés: si el pool es demasiado pequeño y la cobertura anual superaría el máximo de 425h por profesional, también genera con aviso ("El grupo de N profesionales es demasiado pequeño para AP: la cobertura anual de Yh supera el máximo de 425h por profesional (se necesitan al menos M profesionales). K profesionales quedan por encima del máximo de 425h; sobran Zh en total."). Un pool AP grande es válido: cada profesional simplemente hace menos horas.

### 3. Refuerzos AC por horas mensuales (`planAcRefuerzos`)

Tras asignar las guardias AC, para cada mes, en el orden del periodo (de febrero a enero; dentro de un periodo no se repite ningún mes natural), se ordenan los AC por horas que les faltan para 135h (de más a menos). Cada uno recorre sus guardias de ese mes en orden y toma un refuerzo el **día anterior** (D−1) si:

- D−1 está en el mismo mes (las horas cuentan para ese mes);
- no tiene ya una asignación ese día ni el anterior (no es su día de descanso);
- ese día aún queda un refuerzo libre (`dayShifts`);
- no está de vacaciones ese día (`isOnVacation`): nunca se coloca un refuerzo AC en un día de vacaciones del profesional.

Reserva una plaza concreta: la libre más larga del día (a igual duración, la primera de la configuración), para llegar a 135h con menos refuerzos. Cada refuerzo suma las horas de esa plaza y se guarda en el cuadrante AC con `role: 'refuerzo'` y su propio horario; AP hace las plazas restantes con los suyos. Se repite hasta llegar a 135h. Si no hay hueco, se añade un único aviso, con los meses en el orden del periodo: «No hay hueco para más refuerzos y algunos profesionales AC quedan por debajo de 135h en el mes: Dr. X (febrero, faltan 5h); …; Dr. Y (enero, faltan 3h)». Los refuerzos reservados se descuentan de los que cubre AP ese día.

Con el grupo real de 4 AC salen unos 37 refuerzos AC en 2026 (medido con el año natural); febrero y los meses de 30 días son los que más los necesitan.

#### Validación de capacidad

Tras calcular `doctors_per_day`, el algoritmo compara la capacidad de cobertura del periodo con el total de targets (AC: capacidad >= mínimos; AP: capacidad <= máximos):

```python
total_capacity = sum(horas de cada asignación del cuadrante)  # incluye los refuerzos AC
total_target = sum(target_por_médico for médico in grupo)
pool_AC_demasiado_grande = total_capacity < total_target
pool_AP_demasiado_pequeño = total_capacity > total_target
```

Si no se cumple (en AP, pools de < 7 médicos con la aritmética actual), la generación continúa y el aviso final indica que el grupo es demasiado grande (AC) o demasiado pequeño (AP).

Los turnos que quedan sin cubrir por vacaciones y las guardias AC que cubre un AP (ver «Vacaciones» y «Modo hueco y cobertura AP») cuentan para esta comparación con las horas que habrían tenido: sin ellas, unas vacaciones harían parecer el grupo AC demasiado grande o esconderían que un grupo AP es pequeño.

Ejemplos:
- Grupo AC de 4 → capacidad ≈ 6.627h; target = 4×1620 = 6.480h → OK, 1 médico/día.
- Grupo AC de 5 → target = 8.100h > 6.627h → se genera **con aviso** (faltan horas).
- Grupo AP de 17 (el grupo real, `assets/doctors.json`) → con la guardia AP tan larga como la de AC, capacidad ≈ 9.408h; tope = 17×425 = 7.225h < 9.408h → se genera **con aviso** (pool demasiado pequeño; hacen falta al menos 23 médicos).

### 4. Elegir a los médicos: la rueda única

Quién hace cada plaza lo decide un único método, la **rueda única** (`single-wheel`, `scheduling/single-wheel.ts`): una única rueda de guardias para todos los días del periodo y cuatro ruedas por tipo de día (laborables, sábados, domingos, festivos) sólo para los refuerzos. Ver «Rueda única de guardias» y «Mecánica de las ruedas» más abajo.

Cada día se cubren primero las guardias y después los refuerzos, y nadie hace las dos cosas el mismo día. El día de descanso se resuelve con «saltar y conservar turno» y deuda contada.

Los métodos anteriores están **retirados**. `POST /rota/generate` ya no tiene parámetro `strategy` (si un cliente lo envía, se ignora y se genera con la rueda única). `wheels` (cuatro ruedas por tipo de día también para las guardias) y `balanced` (round-robin equilibrado por recuento de turnos, horas y puntero deslizante) sólo sobreviven en los cuadrantes antiguos: se conservan con su valor en `rotas.strategy` y la interfaz los muestra como «Ruedas (retirado)» y «Equilibrado (retirado)». Los cuadrantes nuevos se guardan con `single-wheel`.

**Orden del grupo.** `generateRotas` recorre cada grupo, AC y AP por separado, en el orden recibido en la petición, que es el que muestra la interfaz al generar; no hay aleatoriedad y el resultado es determinista. Ese orden es el de los orígenes de las ruedas y es también el que se guarda en `rotas.pool` (y se devuelve como `doctor_order`). Si el equipo ya tiene el cuadrante del periodo anterior del mismo tipo y comparte algún médico con el grupo actual, el orden no cambia: la continuación sólo decide dónde arranca cada rueda (ver «Continuidad con el periodo anterior»). Compromiso: sin cuadrante del periodo anterior en común, la rotación abre siempre con el primer médico de la lista (en la rueda única), así que reordenar la lista en la interfaz es la forma de cambiar quién empieza.


### 5. Validación de límites de horas (aviso)

Después de que se genera el periodo completo, se verifican las horas totales de cada médico:
- **AC:** cada médico debe tener >= 1.620 horas en el periodo
- **AP:** cada médico debe tener <= 425 horas en el periodo (máximo)

Si algún médico incumple su límite (por debajo en AC, por encima en AP), la rota **se devuelve igualmente** con un único aviso agregado en `warnings` (cuántos médicos incumplen y cuántas horas faltan o sobran en total; si además la capacidad del periodo no encaja con el objetivo, el aviso empieza indicando que el grupo es demasiado grande o demasiado pequeño). La desviación de cada médico es su `hours_vs_target` (negativo = faltan horas; en AP, positivo = sobran horas). El aviso sólo se devuelve al generar; no se persiste.

---

## Restricciones

| ID | Regla | Aplicación |
|----|------|------------|
| RD-1 | Grupos AC/AP separados — un médico pertenece a un solo grupo | **Dura** — `RotaService.generate` rechaza con 400 un médico en los dos grupos |
| RD-2 | Día de descanso: asignado (guardia o refuerzo) en D → no disponible en D+1 dentro del grupo; nadie hace guardia y refuerzo el mismo día | **Dura** para grupos >= 2 × pico de plazas; **blanda** para grupos más pequeños. El refuerzo AC se coloca a propósito en D−1 de su guardia |
| RD-3 | Horas: mínimo 135h/mes y 1.620h por periodo AC, máximo 425h por periodo AP por médico | **Blanda** — si no se cumple, la rota se genera con un aviso y la desviación en las estadísticas |
| RD-4 | Cobertura: hasta el periodo 2026-2027, 1 guardia AC, 1 guardia AP y 1 refuerzo al día (2 en festivo especial y en festivo precedido de otro festivo); desde el 2027-2028, de 0 a 3 turnos de cada papel según la configuración del equipo para la categoría del día (por defecto, los mismos) | **Dura** – `dayShifts` |
| RD-5 | Guardias y refuerzos: horas de festivo | **Dura** – cada turno lleva el horario de su plaza en `dayShifts` (desde el periodo 2027-2028, de la configuración del equipo para la categoría festivo, segundo festivo consecutivo o festivo especial) |
| RD-6 | Guardias y refuerzos: horas del resto de la semana | **Dura** – cada turno lleva el horario de su plaza en `dayShifts`; desde el periodo 2027-2028, de la configuración del equipo: por defecto el sábado no festivo tiene su propio horario de guardia (24h) y de refuerzo (12h), distinto del resto de la semana |
| RD-7 | Refuerzo AC sólo en D−1 de una guardia suya del mismo mes y sólo si le faltan horas | **Dura** — `planAcRefuerzos` |
| RD-8 | Un profesional no hace guardia ni refuerzo en sus días de vacaciones (`teams.doctors[].vacations`); tampoco un refuerzo AC (`planAcRefuerzos`) | **Dura** – también en el descanso blando de la rueda. El salto no genera deuda; si no hay disponibles para todas las plazas del día, las que faltan quedan sin cubrir con aviso, no con error. Excepción en la rueda de guardias AC: si el del puntero está de vacaciones, el puntero avanza sin deuda y la guardia AC la cubre el siguiente AP (RD-9) |
| RD-9 | Guardia AC que deja vacía un AC de vacaciones en el puntero (o la falta de AC disponibles) | **Hueco cubierto por AP** – la rueda AC avanza sin deuda (`vacationGuardiaGap`) y el siguiente de la rueda de guardias AP la cubre con el horario de esa guardia (`guardia_ac`, horas de guardia del AP). Prioridad guardia AP > cobertura > refuerzos; si AP no puede, turno AC sin cubrir con aviso |

---

## Verificación de Factibilidad (pre-generación)

Antes de que se ejecute el bucle principal, el algoritmo valida el grupo:

- **El grupo debe tener al menos 2 × el pico de plazas diarias del grupo** (2 en AC; 6 en AP: guardia + 2 refuerzos), para que siempre haya médicos descansados. Si no, se lanza `InfeasiblePoolError`.
- Si la capacidad del periodo no encaja con el objetivo del grupo (AC demasiado grande, AP demasiado pequeño), la generación **no** se bloquea: se emite un aviso (ver paso 5).

---

## Acoplamiento entre AC y AP

Los grupos son separados y cada uno lleva su propio seguimiento de descansos, pero los cuadrantes ya no son independientes: los refuerzos que reserva un AC se descuentan de los de AP. Por eso se generan juntos, en orden (AC → refuerzos AC → AP) y en una única transacción.

---

## Objetivos de Optimización (orden de prioridad)

1. **Límites de horas** — cada médico de AC debe alcanzar 1.620h y ningún médico de AP debe superar 425h
2. **Equidad de tipo de día** — cada médico obtiene aproximadamente el mismo recuento (±1) de turnos laborables, de sábado y festivos
3. **Equidad de horas** — minimizar la diferencia máximo-mínimo de horas totales entre médicos
4. **Variación de grupo** — evitar que el mismo subconjunto de médicos sea siempre asignado junto (orden de la lista y ruedas)

Los objetivos 2-4 los persiguen las ruedas: cada rueda reparte sus turnos con ±1 mientras no haya choques de descanso. La rueda de guardias no distingue tipo de día, así que el objetivo 2 sólo se cumple de forma aproximada en las guardias (ver su apartado). El objetivo 1 se comprueba tras la generación y, si no se cumple, produce un aviso en lugar de un error.

---

## Tipos de Día y Duraciones

La clasificación del día (festivo / sábado / laborable) es común a AC y AP y no cambia con el periodo. **Precedencia:** Festivo > Sábado > Laborable; un sábado que también es festivo se clasifica como `festivo`, a efectos de estadísticas y de la regla del segundo festivo consecutivo. Las **duraciones de turno** sí dependen del periodo: hasta el periodo 2026-2027 son las de siempre en todos sus días, también en enero de 2027; desde el periodo 2027-2028 (`SHIFTS_2027_FROM_YEAR`) las guardias y los refuerzos salen de la configuración de horarios del equipo (`ShiftConfig`, `scheduling/shift-config.ts`). Las calcula `dayShifts(día, config)` (`scheduling/shifts.ts`), y `usesShifts2027(fecha)` marca qué régimen aplica (`periodOf(fecha) >= SHIFTS_2027_FROM_YEAR`). Desde el periodo 2027-2028 los turnos los fija la categoría del día (`dayCategory`), primera que aplique: festivo especial > segundo festivo consecutivo > festivo (también en sábado o domingo) > sábado > domingo > viernes > lunes a jueves; esa precedencia sólo elige los turnos y no sustituye la clasificación de arriba. «Segundo festivo consecutivo» es un festivo (los domingos cuentan) cuyo día anterior también lo es.

### Hasta el periodo 2026-2027

La guardia es idéntica en AC y AP; el refuerzo, de AP o de AC, tiene su propio horario, distinto del de la guardia del día:

#### Guardia (AC y AP)

| Condición | Tipo de Día | Duración | Turno |
|-----------|------------|---------|-------|
| Domingo, o fecha en conjunto de festivos | `festivo` | 23h | 09:00 → 08:00+1 |
| Sábado (no festivo) | `sábado` | 18h | 15:00 → 09:00+1 |
| Todos los demás días | `laborable` | 17h | 15:00 → 08:00+1 |

#### Refuerzos (de AP o de AC)

| Tipo de Día | Refuerzos | Duración | Turno |
|-------------|-----------|---------|-------|
| festivo especial de sanidad | 2 | 12h | 10:00 → 22:00 |
| festivo precedido de otro festivo | 2 | 12h | 10:00 → 22:00 |
| festivo aislado o primero de una serie | 1 | 12h | 10:00 → 22:00 |
| laborable / sábado | 1 | 7h | 15:00 → 22:00 |

El refuerzo que hace un AC tiene este mismo horario.

### Desde el periodo 2027-2028

Cada categoría de día tiene de 0 a 3 guardias AC, guardias AP y refuerzos, cada uno con su horario, tomados de la configuración del equipo; AC y AP se configuran por separado. La tabla recoge los **valores por defecto** (`DEFAULT_SHIFT_CONFIG`), con una guardia igual en AC y en AP, que cada equipo puede cambiar con «Horarios» (`PUT /teams/:teamId/shift-config`):

| Condición | Guardia (AC y AP) | Refuerzos | Duración refuerzo | Turno refuerzo |
|-----------|--------------------|-----------|--------------------|-----------------|
| Festivo especial | 23h (09:00 → 08:00+1) | 2 | 12h | 10:00 → 22:00 |
| Segundo festivo consecutivo | 23h (09:00 → 08:00+1) | 2 | 12h | 10:00 → 22:00 |
| Festivo (también en sábado o domingo) | 23h (09:00 → 08:00+1) | 1 | 12h | 10:00 → 22:00 |
| Sábado no festivo | 24h (09:00 → 09:00+1) | 1 | 12h | 10:00 → 22:00 |
| Domingo no festivo | 23h (09:00 → 08:00+1) | 1 | 12h | 10:00 → 22:00 |
| Viernes laborable | 18h (15:00 → 09:00+1) | 1 | 7h | 15:00 → 22:00 |
| Lunes a jueves laborable | 17h (15:00 → 08:00+1) | 1 | 7h | 15:00 → 22:00 |

El refuerzo que hace un AC tiene el horario de la plaza de refuerzo que toma.

Un equipo guardado antes de este cambio conserva en la base de datos la forma antigua (una guardia común y un único horario de refuerzo, repetido 1 o 2 veces). `normaliseShiftConfig` la convierte al leerla, sin migración: la guardia pasa a AC y a AP y «Segundo festivo consecutivo» sale del festivo con 2 refuerzos.

---

## Mecánica de las ruedas

Visualización interactiva para presentarla (abrir en el navegador): [`docs/visualizations/ruedas.html`](visualizations/ruedas.html). Simula el periodo 2027-2028 (del 1 de febrero de 2027 al 31 de enero de 2028) con los escenarios «AC · 4 profesionales», «AC · 7 profesionales» y «AP · 8 profesionales» (guardia y refuerzo) y el escenario «AC y AP · vacaciones» (AC 5, AP 8, ambos grupos juntos, con un editor de vacaciones y sin refuerzos AC por déficit), que muestra el modo hueco y la cobertura AP. La calculadora de dotación [`docs/visualizations/dotacion.html`](visualizations/dotacion.html) también las modela, para los periodos «2026-2027» y «2027-2028» (todo el 2026-2027 con el horario histórico, también enero de 2027), con las entradas «Vacaciones por profesional AC (días)» y «Vacaciones por profesional AP (días)» (un bloque seguido por profesional, inicios repartidos de forma uniforme) y los resultados «Guardias AC cubiertas por AP» y «Turnos sin cubrir».

Replica cómo se hacen hoy los cuadrantes a mano. Duraciones, `doctors_per_day`, verificación de factibilidad, estadísticas y avisos no dependen del método; el método sólo decide quién hace cada día.

**Ruedas.** Las guardias recorren una única rueda (ver «Rueda única de guardias»). Los refuerzos tienen cuatro ruedas independientes (laborables, sábados, domingos y festivos) con los punteros escalonados desplazados ⌊N/2⌋; cada día se cubren primero las guardias. Un día va a la rueda de festivos si su fecha es un festivo oficial (`publicHoliday`), aunque caiga en sábado o domingo; si no, a la de domingos si es domingo, a la de sábados si es sábado y a la de laborables en otro caso (`wheelForDay`).

**Orden.** Cada rueda (la de guardias y las de refuerzo) recorre el grupo en el orden de la lista recibida (ver «Orden del grupo») con su propio puntero. Sin cuadrante del periodo anterior los punteros arrancan **escalonados**: laborables en el índice 0, sábados en ⌊N/4⌋, domingos en ⌊2N/4⌋ y festivos en ⌊3N/4⌋, con N el tamaño del grupo (`staggeredInitialPointers`). Con cuadrante previo cada rueda arranca tras el último médico que la usó el periodo anterior, turnos manuales incluidos (ver «Continuidad con el periodo anterior»); las ruedas de refuerzo continuadas no llevan el desplazamiento ⌊N/2⌋. Si todas las ruedas arrancaran desde el primer médico, la cabeza de la lista recibiría a la vez el primer turno de todas las ruedas y el +1 de cada una coincidiría sobre los mismos médicos; escalonar los orígenes reparte esa carga (ver `docs/STRATEGY_COMPARISON.md`). Cada asignación avanza el puntero de su rueda. Si un día requiere varios de una misma rueda (varias guardias, o dos refuerzos en un festivo consecutivo) se toman los siguientes de esa rueda.

**Día de descanso: saltar y conservar turno.** Un médico no está descansado si hizo guardia el día anterior (en cualquier rueda del mismo tipo de rota) o ya ha sido elegido ese mismo día. Al llenar un día se consideran primero, en orden FIFO, los médicos pendientes de esa rueda y después la rueda desde su puntero. Al médico de la rueda que no está descansado se le salta, el puntero avanza y se anota una deuda en la cola de pendientes de esa rueda. Cada salto genera una deuda, aunque el médico ya tuviera otras: la cola admite al mismo médico varias veces (FIFO de turnos debidos). Elegir a un médico desde la cola consume UNA deuda, y un médico nunca sale dos veces el mismo día aunque acumule varias.

**Descanso blando.** Si en todo el grupo no hay suficientes descansados para cubrir el día, se completa con no descansados en el orden de la rueda (pendientes primero). Esos huecos no generan deuda nueva. Sin vacaciones ni coberturas esta rama es inalcanzable desde `generateRota`: el tamaño mínimo del grupo (2 × pico de turnos propios) garantiza siempre suficientes descansados. Si aun así no hay suficientes profesionales distintos se lanza `InfeasiblePoolError` («No hay suficientes profesionales elegibles el …»).

**Vacaciones.** Las vacaciones de cada profesional (`AssignmentInput.vacations`, un `VacationDays`: id → fechas ISO, que `vacationDaysForPeriod` calcula con las del equipo para el periodo, recortadas del 1 de febrero al 31 de enero) son una restricción **dura**, también en el descanso blando. A quien toca y está de vacaciones se le salta **sin apuntar deuda**: su turno pasa a los siguientes y, al volver, ocupa su sitio natural en la rueda (como en la corrección de resonancia, no es un conflicto de descanso). Las deudas que ya tuviera por descanso se conservan, sin cobrarse, hasta que vuelva. Si un día hay menos profesionales disponibles que plazas se cubren las que se puedan, primero la guardia, y el resto queda **sin cubrir**, nunca un error (la comprobación de médicos suficientes mide el grupo entero y sólo sus turnos propios). `assignSingleWheel` devuelve cada día una posición por plaza (`DaySlots`: `guardias` y `refuerzos`, con `undefined` en las que quedan sin cubrir, que son las últimas de cada papel salvo en el modo hueco), y `finalizeRota` añade un único aviso por cuadrante: «Quedan N turnos de AC sin cubrir porque no hay profesionales disponibles por vacaciones: 2027-08-05 (guardia), 2027-08-06 (refuerzo).» («Queda 1 turno de …» en singular; fechas ISO). Un día con todas las plazas sin cubrir no tiene filas en el cuadrante, así que la consulta puede no devolver esa fecha. Los objetivos de horas (135h/mes, 1.620h por periodo AC; 425h por periodo AP) **no se prorratean** por las vacaciones.

**Modo hueco y cobertura AP.** Para que las vacaciones no alteren la cadencia de las guardias AC, la rueda de guardias del grupo AC usa la opción `vacationGuardiaGap` de `assignSingleWheel` (sólo AC; AP y los refuerzos no la usan). En cada guardia, tras cobrar las deudas pendientes libres de la cola, si el profesional del puntero está de vacaciones, el puntero avanza un puesto **sin deuda** y esa guardia AC queda como **hueco**: no se busca a otro AC, así que el resto conserva exactamente las fechas de guardia que tendría sin vacaciones. Un ausente al que se llega tras un salto por descanso se salta sin deuda como siempre, y le toca al siguiente. Con varias guardias AC al día se decide plaza a plaza, así que puede quedar vacía sólo una de ellas. Toda guardia AC sin cubrir, por un hueco o porque no queda ningún AC disponible, pasa al grupo AP con su horario (`acGuardiaGapsByDay` de `assignRota`): ese día la rueda de guardias AP llena primero las guardias AP (`role: 'guardia'`) y después una **cobertura** (`role: 'guardia_ac'`) por cada una, seguidas de los refuerzos. La cobertura se guarda en el cuadrante AP (sin migración: `rota_assignments.role` es `varchar(20)`), con el horario y las horas de la guardia AC que cubre, cuenta como horas de guardia del AP para el máximo de 425h y gasta el turno de la rueda de guardias AP. Si faltan AP disponibles, la prioridad es guardia AP > cobertura > refuerzos (sale sola, porque la rueda de guardias se llena antes), y el tamaño mínimo del grupo AP (`minPool`) no cuenta las coberturas. Una cobertura que AP no puede hacer es un turno AC sin cubrir: entra en el aviso del cuadrante AC («Queda 1 turno de AC sin cubrir …»); las cubiertas no avisan. En `finalizeRota` de AC, las horas de los huecos cuentan como capacidad de cobertura igual que las sin cubrir, para no culpar al tamaño del grupo. Los refuerzos AC por déficit mensual (`planAcRefuerzos`) se planifican después, como antes, y un día con hueco puede recibir uno. Un día con hueco no tiene fila AC: el calendario y el Excel muestran a ese AP en el bloque AC con el sufijo «(AP)».

**Turnos de distinta duración.** Si los turnos cubiertos de un mismo papel y día duran distinto, el más largo va al elegido que menos horas acumula en ese papel (`assignShifts` en `assignment.service.ts`; a igualdad, manda el orden de elección). Sin esto, con una guardia de 6h y otra de 12h y un grupo par, la rueda daría siempre la corta a los mismos (con 4 médicos, 558h de diferencia en un periodo; con el reparto, 12h). Se aplica por separado a guardias AC, guardias AP, coberturas y refuerzos, y sólo decide quién hace cada turno, no quién trabaja ese día. Con duraciones iguales, cada uno hace el turno de su plaza. Las filas se guardan en el orden de elección, no en el de los horarios, porque la continuación del periodo siguiente parte del último elegido.

**Compromisos.** El reparto por rueda es exacto (±1) mientras no haya choques; los choques se compensan con la cola de pendientes, pero no se optimiza el equilibrio global de horas, por lo que pueden aparecer avisos de horas que un método por recuento evitaría.

### Resonancia semanal y su corrección

Si la cadencia semanal coincide con el tamaño del grupo, una rueda de laborables da un número exacto de vueltas por semana y el mismo médico cae siempre en el mismo día de la semana. Con **5 médicos** y semanas de 5 laborables, la rueda da una vuelta exacta cada semana: el viernes lo hace siempre el mismo médico, que además nunca está descansado el sábado. Sin corrección, con AC de 5 médicos en 2026 (festivos de la Comunidad Valenciana) un médico hace **25 viernes, 15 de ellos seguidos**, frente a 2–8 del resto.

**Corrección** (`breakWeeklyResonance`, activada por defecto en `assignSingleWheel`): si los refuerzos configurados de una semana completa de lunes a viernes son **múltiplo del tamaño del grupo** (5 médicos con un refuerzo al día; 5 o 10 con dos), el **lunes de cada semana con 5 laborables** el puntero de la rueda de refuerzos de laborables avanza un puesto antes de asignar (la rueda única de guardias no es una rueda de laborables y no se corrige). Al médico saltado **no se le apunta deuda**: no es un conflicto de descanso sino un giro del orden, igual que hace a mano quien prepara el cuadrante. Se aplica todo el periodo, desde la primera semana completa.

- En una semana completa el saltado hace el viernes, así que nadie pierde guardias: el día de cada médico va rotando semana a semana.
- No se salta en semanas con un festivo entre semana (ya descolocan la rueda por sí solas y saltar quitaría una guardia al saltado) ni en semanas partidas por el principio o el fin del periodo (`startsFullWorkWeek`).
- Resultado en el mismo caso: viernes 9/10/11/10/8 por médico, como mucho 2 seguidos, y guardias totales 71–74 (antes 72–74).
- Con un refuerzo al día y cualquier otro tamaño de grupo el cuadrante es idéntico al de antes. Se cuentan los refuerzos configurados, los haga un AP o un AC.
- **Múltiplos de 5 (10, 15, 20) con un refuerzo al día.** La rueda de laborables da la vuelta en 2, 3 o 4 semanas y a cada médico le tocan casi siempre los mismos días laborables. Medido en 2026 y 2027 (sólo guardias), la mayor diferencia entre médicos en guardias de un mismo día de la semana es de 15–18 con 10 médicos y de 11–13 con 15, frente a 5–9 con 6, 9 u 11. No se corrige: un salto semanal quitaría guardias al saltado, y en los refuerzos los sábados, domingos, festivos y horas no se ven afectados, porque cada tipo de día tiene su rueda.


## Rueda única de guardias

Visualización interactiva: [`docs/visualizations/ruedas.html`](visualizations/ruedas.html), con el simulador y el caso de los grupos de 7 médicos.

Es el único método de asignación (`scheduling/single-wheel.ts`, `assignSingleWheel`; se persiste como `single-wheel` en `rotas.strategy`). Usa la mecánica de ruedas descrita arriba; lo propio de la rueda única es cómo se agrupan los días para las guardias.

- **Guardias: una sola rueda para todos los días.** Laborables, sábados, domingos, festivos y festivos especiales comparten un único puntero y una única cola de deuda. La rueda recorre el grupo en el orden recibido y, sin cuadrante previo, arranca en el índice 0; con él arranca tras el último médico de guardia del periodo anterior (ver «Continuidad con el periodo anterior»). Con una guardia al día, sin choques de descanso y sin cuadrante previo, el día *i* del periodo lo hace el médico *i mod N*: es lo que pasa con la guardia AC, que no tiene refuerzos.
- **Refuerzos: cuatro ruedas por tipo de día.** Laborables, sábados, domingos y festivos, con los punteros escalonados (0, ⌊N/4⌋, ⌊2N/4⌋, ⌊3N/4⌋) desplazados ⌊N/2⌋.
- **Choques.** Si quien toca en la rueda de guardias hizo un refuerzo el día anterior, se le salta con deuda y la cobra en el siguiente turno de la rueda («saltar y conservar turno»). Lo mismo en las ruedas de refuerzo. El descanso blando y `InfeasiblePoolError` son los descritos en «Mecánica de las ruedas».
- **Resonancia semanal.** La corrección semanal sólo se aplica a la rueda de refuerzos de laborables, porque la rueda única de guardias no es una rueda de laborables.
- **Grupos múltiplos de 7** (`breakLapResonance`, activada por defecto). Si el tamaño del grupo es múltiplo de 7, cada vuelta de la rueda dura un número exacto de semanas y cada médico caería siempre el mismo día de la semana (con 7 médicos, uno haría los 52 domingos del periodo). Por eso, cada N días (N = tamaño del grupo, a partir del segundo bloque) la rueda de guardias avanza un puesto **sin apuntar deuda**. El saltado hace el último día de esa vuelta, así que nadie pierde guardias, y el día de la semana de cada médico se desplaza uno por vuelta. Con una guardia todos los días y cualquier otro tamaño la rueda no gira.

  | Grupo (2026 / 2027) | Sábados, sin → con | Domingos y festivos, sin → con | Horas, sin → con | Mayor diferencia en un mismo día de la semana, sin → con |
  |---|---|---|---|---|
  | AC 7 | 51 → 2 / 49 → 2 | 52 → 4 / 51 → 4 | 264 → 53 / 269 → 57 | 53 → 1 / 53 → 1 |
  | AP 14 | 22 → 4 / 20 → 6 | 20 → 6 / 20 → 6 | 126 → 27 / 107 → 32 | 27 → 6 / 26 → 6 |
  | AP 21 | 16 → 3 / 17 → 4 | 15 → 6 / 16 → 4 | 94 → 49 / 99 → 46 | 17 → 6 / 18 → 4 |

  Cada cifra es la diferencia entre el médico que más tiene y el que menos (`generateRotas`, festivos de la Comunitat Valenciana). Sábados, domingos y festivos, y días de la semana cuentan guardias; las horas incluyen también los refuerzos. En AP los saltos por los refuerzos descolocan algo la rueda, así que el giro no cae siempre en el puesto exacto, pero el efecto se mantiene. Los grupos de 13, 15 y 17 dan cifras idénticas con y sin la corrección.

  **Nota sobre las horas de 2027:** esta medición es anterior al cambio de horarios de 2027 (ver «Tipos de Día y Duraciones») y, en las filas AP (14, 21), también anterior a la corrección de la guardia AP (antes usaba por error el horario de refuerzo, 7h/12h, en vez del horario de guardia). Los recuentos de guardias (sábados, domingos y festivos, mismo día de la semana) no dependen de la duración y siguen siendo válidos en todas las filas. La columna de horas de AC 7 sigue siendo válida en 2026 (la guardia AC no cambió), pero no en 2027 (nuevo régimen de horarios). Las columnas de horas de AP 14 y AP 21, tanto en 2026 como en 2027, están desactualizadas: se midieron con la guardia AP en 7h/12h en vez de con su horario de guardia correcto.

- **Varias guardias al día, o días sin ninguna: el giro se elige midiendo.** Si el grupo no tiene exactamente una guardia todos los días del periodo, ningún giro fijo vale: el mismo que rompe una resonancia crea otra (con 7 AC y el domingo sin guardia, girar un puesto por vuelta anula la deriva natural y deja 180h de diferencia). `assignRota` prueba una lista corta y fija de giros (`GUARDIA_TURNS`): ninguno, un puesto cada 1, 2, 3 o 4 vueltas y de 2 a 5 puestos cada vuelta. Se queda con el de menor `assignmentUnevenness` y, en empate, con el primero, así que el resultado es determinista. La vuelta puede acabar a mitad de día: la rueda gira ahí, entre dos plazas, y cada vuelta sigue dando una guardia a cada uno. Se mide el resultado real de cada giro, con el reparto de turnos de distinta duración, las vacaciones, la continuación y los refuerzos ya aplicados. La puntuación suma, en horas:
  - la diferencia máx-mín de horas totales del grupo: guardias propias, coberturas y refuerzos, las mismas de las estadísticas y los límites (en AC, sólo las guardias, porque sus refuerzos se planifican después). A cambio, la diferencia de horas de guardia puede subir en algún caso;
  - 2h por cada guardia propia de diferencia en un mismo día de la semana (`WEEKDAY_SPREAD_WEIGHT`), porque con turnos de igual duración las horas no detectan a quien queda fijo en un día;
  - hasta 50h según la proporción de guardias compartidas que alguien hace con un mismo compañero (`SAME_PARTNER_WEIGHT`). Sin este término, con 2 guardias al día y un grupo par casi siempre ganaba no girar y las parejas quedaban fijas todo el periodo.

  Medido en los periodos 2027-2028 a 2029-2030, con grupos de 4 a 28 y 2 o 3 guardias todos los días, de lunes a jueves, de lunes a viernes, el sábado o el fin de semana, y con días sin guardia (diferencia máx-mín de horas totales, «fijo» = un puesto en cada vuelta exacta):

  | Casos | Mediana, fijo → elegido | Percentil 95 | Peor caso | Casos con más de 48h |
  |---|---|---|---|---|
  | Sin vacaciones ni refuerzos (1.722) | 41 → 26 | 114 → 43 | 444 → 60 | 629 → 28 |
  | Con 15 días de vacaciones por profesional (1.722) | 63 → 39 | 138 → 67 | 521 → 107 | 1.132 → 476 |
  | Con 1 refuerzo diario (1.554) | 65 → 41 | 148 → 65 | 448 → 93 | 1.159 → 475 |
  | Con las dos cosas (1.554) | 80 → 53 | 172 → 82 | 403 → 132 | 1.341 → 921 |

  Las vacaciones y los refuerzos descolocan la rueda y ningún giro lo compensa del todo. Con una guardia al día, donde nada cambia, el percentil 95 es de 96h con un refuerzo diario y de 137h si además hay vacaciones. El peor caso son dos guardias de 12h de lunes a viernes con el grupo mínimo (6 profesionales), un refuerzo y vacaciones.
- **Giro de las ruedas de refuerzos.** Las ruedas cuyas categorías de día tienen todas 2 o más refuerzos configurados giran un puesto cuando un día empieza en vuelta exacta, para no emparejar siempre a los mismos; en la de laborables, sólo si no actúa ya la corrección semanal.

**Compromisos.** El número de guardias por médico queda igualado (±1, salvo deuda pendiente a final de periodo), pero no el de guardias de cada tipo de día: un médico puede acumular más sábados o festivos que otro, y por tanto más horas, porque la guardia de festivo dura más. La resonancia se corrige con el giro de la rueda (ver arriba).


---

## Comparación de equidad: Rueda única frente a Ruedas (retirado)

> **Registro histórico:** «Ruedas» (`wheels`, cuatro ruedas por tipo de día también para las guardias) se retiró en noviembre de 2026 y su código ya no existe. Esta medición, hecha cuando ambos métodos convivían, se conserva como justificación de la decisión; ya no se puede reproducir y los resultados de la rueda única no han cambiado.

Medición de noviembre de 2026, con la corrección de los múltiplos de 7 incluida. Son 34 casos: AC de 4 a 7 médicos (con AP de 17) y AP de 9 a 21 médicos (con AC de 4), en 2026 y 2027. Se generan con `generateRotas` (refuerzos AC incluidos) y festivos nacionales y de la Comunitat Valenciana. Cada cifra es la diferencia entre el médico que más tiene y el que menos: cuanto más baja, más justo. El orden del grupo no cambia estas diferencias, porque los médicos de la prueba son intercambiables.

- Sábados, domingos y festivos, número de guardias y día de la semana cuentan **guardias**.
- Las horas, totales o de fin de semana y festivo, incluyen también los **refuerzos**.

**Nota sobre las horas de 2027:** esta medición es anterior al cambio de horarios de 2027 (ver «Tipos de Día y Duraciones») y, en las filas AP (17, 21), también anterior a la corrección de la guardia AP (antes usaba por error el horario de refuerzo, 7h/12h, en vez del horario de guardia). Los recuentos de guardias (sábados, domingos y festivos, número de guardias, mismo día de la semana) no dependen de la duración y siguen siendo válidos en todas las filas. Las cifras de horas (totales y de fin de semana/festivo) de AC 4 siguen siendo válidas en 2026 (la guardia AC no cambió), pero no en 2027 (nuevo régimen de horarios). Las de AP 17 y AP 21 están desactualizadas en las dos columnas: se midieron con la guardia AP en 7h/12h en vez de con su horario de guardia correcto.

### Quién gana en cada medida (de 34 casos)

| Medida | Ruedas | Rueda única | Empate |
|---|---|---|---|
| Domingos y festivos | **34** | 0 | 0 |
| Sábados | **30** | 0 | 4 |
| Horas en fin de semana y festivo | **32** | 2 | 0 |
| Horas totales | **21** | 13 | 0 |
| Número de guardias | 0 | **22** | 12 |
| Mismo día de la semana | 7 | **19** | 8 |
| Meses de un AC por debajo de 135 h | 2 | **4** | 28 |

### Por tipo de grupo

- **Fines de semana y festivos:** «Ruedas» es más justo en todos los casos. Reparte sábados, domingos y festivos con una diferencia de 0 a 2; con la rueda única es de 1 a 8, porque esos días caen donde caigan en la rueda.
- **Horas totales:** en AP gana «Ruedas» en 21 de 26 casos. En AC gana la rueda única en los 8 casos, porque los refuerzos que completan las 135 h al mes compensan a quien hace menos festivos.
- **Número de guardias:** la rueda única siempre lo iguala (0–1). «Ruedas» deja diferencias de 1 a 4.
- **Día de la semana:** la rueda única reparte mejor qué día laborable le toca a cada uno. Con «Ruedas» y grupos de 10 o 15 médicos queda la resonancia suave de los múltiplos de 5 (diferencias de 11 a 16).
- **Grupos de 7, 14 y 21:** con la corrección, la rueda única ya no tiene casos rotos. AP 14 y AP 21 quedan en la media del método.
- **AC de 6 o 7 médicos:** no son representativos. El grupo es demasiado grande y los dos métodos generan avisos y muchos meses por debajo de 135 h.

### Grupos reales (2026 / 2027)

| Grupo | Método | Horas | Horas finde y festivo | Sábados | Domingos y festivos | Guardias |
|---|---|---|---|---|---|---|
| AC 4 | Ruedas | 34 / 33 | **48 / 54** | 1 / 1 | **1 / 1** | 2 / 1 |
| | Rueda única | **7 / 21** | 92 / 103 | 1 / 1 | 3 / 5 | **1 / 1** |
| AP 17 | Ruedas | 50 / **31** | **43 / 31** | **0 / 1** | **1 / 1** | 2 / 1 |
| | Rueda única | **39** / 41 | 48 / 60 | 5 / 4 | 4 / 5 | **1 / 1** |
| AP 21 | Ruedas | **26 / 31** | **19 / 31** | **1 / 1** | **1 / 1** | 2 / 2 |
| | Rueda única | 49 / 46 | 84 / 74 | 3 / 4 | 6 / 4 | 2 / 1 |

### Conclusión

Si justo significa repartir bien los turnos que más pesan (sábados, domingos y festivos), «Ruedas» es más equitativo, y en AP también en horas. La rueda única gana en igualar el número de guardias, en las horas totales de AC y en no repetir el mismo día laborable. Con la corrección de los múltiplos de 7 ya no tiene casos rotos, pero cada médico puede acabar con 3 a 8 domingos o festivos más que otro. Quedarse con la rueda única fue una decisión de producto: depende de qué disparidad pesa más para los médicos.

---

## Compromisos y Limitaciones

- **Reglas fijas, no optimización.** Las ruedas reproducen el método manual: cada día sale quien toca en la rueda, salvo los saltos por descanso. No se busca el mejor reparto global; para garantizar la optimalidad (p. ej. de horas o de festivos por médico) haría falta un solver de programación por restricciones (p. ej., Google OR-Tools).
- **Sin retroceso.** Una vez asignado un día, nunca se revisita. Esto mantiene el algoritmo en O(D × N) donde D = días del periodo y N = tamaño del grupo, pero significa que no puede recuperarse de elecciones subóptimas tempranas.
- **Suavidad del día de descanso.** Para grupos pequeños, aplicar días de descanso estrictos puede crear callejones sin salida. El algoritmo degrada graciosamente permitiendo médicos sin descanso cuando es necesario, en lugar de fallar.
- **Vacaciones sin prorrateo.** Los objetivos de horas no se reducen por los días de vacaciones: un profesional con muchas vacaciones puede quedar por debajo de su mínimo (AC) y el cuadrante sale con el aviso de siempre. Como el salto por vacaciones no genera deuda, a la vuelta no recupera los turnos perdidos.
- **Guardia sin cubrir.** Si todo el grupo está de vacaciones un día (o no queda nadie descansado y disponible), la guardia queda sin cubrir con aviso (en AC, salvo que sea un hueco que cubre AP). Esa guardia no se puede rellenar a mano: la adición manual (`POST /rota/:year/:rotaType/add`) sólo añade refuerzos y, si el grupo tiene guardias configuradas ese día, exige que ya haya una. Un refuerzo sin cubrir sí se puede añadir a mano. En un día con la guardia AC cubierta por AP, la guardia existe (en el cuadrante AP, `guardia_ac`), así que añadir un refuerzo en AC ese día funciona.
- **Cobertura AP.** La guardia AC cubierta por un AP (`guardia_ac`) se puede cambiar por otro AP con `PATCH /rota/:year/AP/replace` (conserva el papel; en la interfaz, arrastrando sobre ese día en la pestaña AP), y la sustitución entre grupos (`old_rota_type`) sigue admitiendo sólo refuerzos: sustituirla por un AC devuelve 400 «… cubre la guardia AC el AAAA-MM-DD». La cobertura es de mejor esfuerzo: no sube el tamaño mínimo del grupo AP, y puede empujar a un AP por encima de 425h, con el aviso de siempre.
- **Límites blandos.** El algoritmo no rechaza calendarios que no cumplen los límites: con grupos AC muy grandes no hay suficientes horas para distribuir, y con grupos AP muy pequeños las horas exceden el máximo por médico; en ambos casos el cuadrante se entrega con un aviso y la desviación por médico.

---

## Estructuras de Datos

| Estructura | Tipo | Propósito |
|-----------|------|---------|
| `lastAssigned` | `Map<médico, fecha>` | Última fecha asignada por médico — filtrado de día de descanso |
| `Wheel.pointer` | `int` | Posición de cada rueda en el grupo; avanza con cada asignación o salto |
| `Wheel.pending` | `médico[]` (FIFO, admite repetidos) | Turnos debidos a médicos saltados por el día de descanso |
| `vacations` | `Map<id, Set<fecha ISO>>` (`VacationDays`) | Días de vacaciones de cada profesional en el periodo – filtro duro en las ruedas y en `planAcRefuerzos` |
| `Wheel.consumed`, `Wheel.turnedAt` | `int` | Plazas propias que ha dado la rueda y las que llevaba en su último giro por vuelta exacta |
| `DaySlots` (resultado de `assignSingleWheel`) | `{ guardias, refuerzos }` por día | Una posición por plaza, `undefined` si queda sin cubrir; en `guardias`, las propias y después las coberturas |
| `GuardiaTurn` (opción `guardiaTurn` de `assignSingleWheel`) | `{ laps, steps }` | Giro de la rueda de guardias: cada `laps` vueltas (0 = nunca) avanza `steps` puestos sin deuda; sin ella, la regla de los múltiplos de 7 |
| `vacationGuardiaGap` (opción de `assignSingleWheel`) | `boolean` (por defecto `false`) | Modo hueco: sólo el grupo AC; el AC de vacaciones en el puntero de la rueda de guardias deja un hueco que cubre AP (`guardia_ac`) |
| `wheelsByRole` | `{ guardia, refuerzo } → Record<rueda, Wheel>` | Juego de ruedas de cada papel; las cuatro claves de guardia apuntan a la misma rueda única |

Todas las estructuras se crean al inicio de cada generación. Lo único que cruza de un periodo a otro es lo que se lee del cuadrante persistido (ver más abajo); las deudas (`Wheel.pending`) y la fase de la corrección de resonancia no se trasladan.

### Continuidad con el periodo anterior

Al generar el periodo Y de un equipo, si existe el cuadrante del periodo Y-1 (guardado como `year - 1`) del mismo tipo (AC o AP) y comparte algún médico con el grupo actual, Y continúa el inicio de sus ruedas. Es automático: no hay parámetro en la API ni aviso. Se lee de lo persistido (`rotas.pool` y `rota_assignments`, ediciones manuales incluidas; `RotaService.loadPreviousPeriodRotas`) y `scheduling/continuation.ts` lo traduce (`PreviousPeriod`, `PreviousPeriodRota`, que llegan a `generateRotas` como `previousPeriod`):

- **Orden del grupo**: no cambia; es el de la petición, también al continuar. Los médicos que se fueron no aparecen y los nuevos van donde los sitúe esa lista.
- **Punteros** (`buildWheelContinuation`): cada rueda (la rueda única de guardias y las cuatro de refuerzos de AP) arranca en el médico siguiente al último que hizo un turno de esa rueda en Y-1. El «siguiente» se mide en el orden de la petición actual. Si ese médico se fue, arranca en el siguiente superviviente según el orden persistido de Y-1 (circular), en la posición que ese superviviente ocupa en el orden actual; si no está en ninguno de los dos órdenes, esa rueda arranca por defecto. Si no hay ningún médico en común, `buildWheelContinuation` devuelve `undefined` y no hay continuación. Los días del periodo Y-1 se reclasifican (`classifyPeriod(Y-1, …)`) para saber a qué rueda pertenecía cada turno. La rueda de guardias AP cuenta también las filas `guardia_ac` (la cobertura va después de la guardia AP del día), y la de guardias AC arranca tras el último AC que hizo guardia AC y avanza además una posición por cada guardia AC configurada en los días posteriores de Y-1 (los huecos del final del periodo), para conservar la cadencia. Esas plazas se cuentan con la configuración vigente del equipo; un día sin guardias AC configuradas no es un hueco, y un hueco del mismo día que la última guardia no se distingue (a lo sumo desplaza el arranque un puesto); un cuadrante sin huecos da el mismo resultado de siempre.
- **Descanso del 1 de febrero**: quien trabajó el 31 de enero de Y (último día del periodo Y-1) descansa el 1 de febrero de Y en su grupo, también para los refuerzos AC de `planAcRefuerzos`.
- **No se arrastran** la deuda pendiente ni la fase de la corrección de resonancia de múltiplos de 7.

Sin cuadrante del periodo Y-1, o sin médicos en común, no hay continuación: las ruedas arrancan por defecto sobre el orden de la petición (escalonadas en `wheels`, en el índice 0 la rueda única de guardias).
