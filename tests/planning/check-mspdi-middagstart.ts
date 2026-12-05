import { installDOMParser } from './xmldom-shim';
import { createCheckKit } from './checkKit';
import { assignment, assignments, snapshotMspdi, task, timephased, wrap } from './mspdiHandmatigFixtures';

installDOMParser();
const { eq, finish } = createCheckKit();

const nightCalendar = '<Calendars><Calendar><UID>9</UID><Name>Nacht</Name><IsBaseCalendar>1</IsBaseCalendar>'
  + '<BaseCalendarUID>-1</BaseCalendarUID><WeekDays>'
  + [1, 2, 3, 4, 5, 6, 7].map((d) => d === 1 || d === 7
    ? `<WeekDay><DayType>${d}</DayType><DayWorking>0</DayWorking></WeekDay>`
    : `<WeekDay><DayType>${d}</DayType><DayWorking>1</DayWorking><WorkingTimes><WorkingTime>`
      + '<FromTime>22:00:00</FromTime><ToTime>06:00:00</ToTime></WorkingTime></WorkingTimes></WeekDay>').join('')
  + '</WeekDays><Exceptions/></Calendar></Calendars>';

const nightTask = (start: string, finishAt: string, hours: number, extra = '') =>
  `<Task><UID>1</UID><ID>1</ID><Name>Nachtdienst</Name><OutlineLevel>1</OutlineLevel><CalendarUID>9</CalendarUID>
  <Start>${start}</Start><Finish>${finishAt}</Finish><Duration>PT${hours}H0M0S</Duration>${extra}</Task>`;

const period = (type: 1 | 2, from: string, to: string, value: string) => `<TimephasedData><Type>${type}</Type><UID>1</UID>
  <Start>${from}</Start><Finish>${to}</Finish><Unit>2</Unit><Value>${value}</Value></TimephasedData>`;

const rows = (snap: Awaited<ReturnType<typeof snapshotMspdi>>) =>
  (snap.exported[0] ?? []).map(([start, , kind, value]) => [start, kind, value]);

async function main(): Promise<void> {
  const afternoon = await snapshotMspdi(wrap(
    task(1, 'Middagstart', '2026-03-09T13:00:00', '2026-03-10T16:00:00',
      '<ActualStart>2026-03-09T13:00:00</ActualStart><PercentComplete>27</PercentComplete>'),
    assignments(assignment(1, 1, 'PT3H0M0S', 'PT8H0M0S',
      `${timephased(2, '2026-03-09', '13:00', '16:00', 'PT3H0M0S')}${timephased(1, '2026-03-10')}`)),
    '2026-03-09T16:00:00',
  ));
  eq('middag: 3 uur gedaan op 9 maart en 8 uur restwerk op 10 maart',
    rows(afternoon).map(([start, kind, value]) => [start.slice(0, 10), kind, value]), [
      ['2026-03-09', 'actual', 'PT3H0M0S'],
      ['2026-03-10', 'remaining', 'PT8H0M0S'],
    ]);
  eq('middag: heropend dezelfde verdeling als bij het eerste openen',
    afternoon.reopened.Middagstart, afternoon.read.Middagstart.contour);

  const night = await snapshotMspdi(wrap(
    nightTask('2026-03-09T22:00:00', '2026-03-10T06:00:00', 8),
    nightCalendar + assignments(assignment(1, 1, 'PT0H0M0S', 'PT8H0M0S',
      period(1, '2026-03-09T22:00:00', '2026-03-10T06:00:00', 'PT8H0M0S'))),
    '2026-03-02T07:00:00',
  ));
  eq('nacht: de dienst van maandag 22:00 tot dinsdag 06:00 blijft één rij op maandag',
    rows(night), [['2026-03-09T22:00:00', 'remaining', 'PT8H0M0S']]);
  eq('nacht: heropend dezelfde verdeling als bij het eerste openen',
    night.reopened.Nachtdienst, night.read.Nachtdienst.contour);

  const tail = await snapshotMspdi(wrap(
    nightTask('2026-03-10T02:00:00', '2026-03-11T06:00:00', 12,
      '<ActualStart>2026-03-10T02:00:00</ActualStart><PercentComplete>33</PercentComplete>'),
    nightCalendar + assignments(assignment(1, 1, 'PT4H0M0S', 'PT8H0M0S',
      period(2, '2026-03-10T02:00:00', '2026-03-10T06:00:00', 'PT4H0M0S')
      + period(1, '2026-03-10T22:00:00', '2026-03-11T06:00:00', 'PT8H0M0S'))),
    '2026-03-10T06:00:00',
  ));
  eq('nacht: een start in de staart van de maandagdienst houdt het restwerk in de dienst van dinsdag',
    rows(tail), [
      ['2026-03-10T02:00:00', 'actual', 'PT4H0M0S'],
      ['2026-03-10T22:00:00', 'remaining', 'PT8H0M0S'],
    ]);
  eq('nacht: heropend dezelfde verdeling als bij het eerste openen',
    tail.reopened.Nachtdienst, tail.read.Nachtdienst.contour);
  finish('check-mspdi-middagstart');
}

void main();
