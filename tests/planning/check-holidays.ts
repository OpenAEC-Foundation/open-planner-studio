import {
  easterSunday, generateHolidays, HOLIDAY_COUNTRIES, HOLIDAY_SETS,
  NL_SET, DE_SET, UK_SET, US_SET, type HolidayCountry,
} from '@/engine/calendar/holidays';
import { formatDate, parseDate } from '@/utils/dateUtils';
import { materializeHolidays, type BouwvakChoice } from '@/engine/calendar/generateCalendarHolidays';
import { CalendarEngine } from '@/engine/scheduler/CalendarEngine';
import { checkVoltooid } from './checkKit';

const diffs: string[] = [];
const eq = (label: string, got: unknown, want: unknown) => {
  if (got !== want) diffs.push(`${label}: verwacht ${JSON.stringify(want)}, kreeg ${JSON.stringify(got)}`);
};

function startOf(list: { name: string; startDate: string }[], name: string): string | null {
  return list.find((h) => h.name === name)?.startDate ?? null;
}
function has(list: { name: string }[], name: string): boolean {
  return list.some((h) => h.name === name);
}

{
  const bolivia = Object.values(HOLIDAY_SETS).find(set => String(set.country) === 'BO');
  eq('Bolivia beschikbaar in de feestdagengenerator', Boolean(bolivia), true);
  if (bolivia) {
    const dates = (year: number, region?: string) => generateHolidays(bolivia, region, year, year)
      .map(h => h.startDate === h.endDate ? h.startDate : `${h.startDate}/${h.endDate}`)
      .sort();
    const national2026 = [
      '2026-01-01', '2026-01-02', '2026-01-23', '2026-02-16/2026-02-17', '2026-04-03',
      '2026-05-01', '2026-06-04', '2026-06-05', '2026-06-22', '2026-08-06', '2026-08-07',
      '2026-11-02', '2026-12-25',
    ];
    const regional = (year: number, region: string) => dates(year, region).filter(date => !dates(year).includes(date));
    eq('BO 2026: volledig landelijk', dates(2026).join(','), national2026.join(','));
    eq('BO La Paz 2026: 16 juli', regional(2026, 'L').join(','), '2026-07-16');
    eq('BO Potosí 2026: 10 november', regional(2026, 'P').join(','), '2026-11-10');
    eq('BO Santa Cruz 2026: 24 én 25 september', regional(2026, 'S').join(','), '2026-09-24,2026-09-25');
    eq('BO Santa Cruz 2027: alleen 24 september', regional(2027, 'S').join(','), '2027-09-24');
    eq('BO La Paz 2028: zondag 16 juli verschuift naar maandag', regional(2028, 'L').join(','), '2028-07-17');
    eq('BO 2027: weer 22 januari en Kerst blijft zaterdag', dates(2027).join(','), [
      '2027-01-01', '2027-01-22', '2027-02-08/2027-02-09', '2027-03-26', '2027-05-01',
      '2027-05-27', '2027-06-21', '2027-08-06', '2027-11-02', '2027-12-25',
    ].join(','));
  }
}

{
  const mexico = Object.values(HOLIDAY_SETS).find(set => String(set.country) === 'MX');
  eq('Mexico beschikbaar in de feestdagengenerator', Boolean(mexico), true);
  if (mexico) {
    const dates = (year: number, region?: string) => generateHolidays(mexico, region, year, year)
      .map(h => h.startDate)
      .sort();
    eq('MX 2026: LFT art. 74', dates(2026).join(','), [
      '2026-01-01', '2026-02-02', '2026-03-16', '2026-05-01', '2026-09-16', '2026-11-16', '2026-12-25',
    ].join(','));
    eq('MX 2027: met federale verkiezingsdag', dates(2027).join(','), [
      '2027-01-01', '2027-02-01', '2027-03-15', '2027-05-01', '2027-06-06', '2027-09-16', '2027-11-15', '2027-12-25',
    ].join(','));
    eq('MX 2024: machtsoverdracht 1 oktober en verkiezingen', dates(2024).join(','), [
      '2024-01-01', '2024-02-05', '2024-03-18', '2024-05-01', '2024-06-02', '2024-09-16', '2024-10-01', '2024-11-18', '2024-12-25',
    ].join(','));
    eq('MX 2030: weer 1 oktober', dates(2030).includes('2030-10-01'), true);
    eq('MX 2025 en 2026: geen 1 oktober', dates(2025).includes('2025-10-01') || dates(2026).includes('2026-10-01'), false);
    eq('MX 2018: machtsoverdracht nog op 1 december', dates(2018).includes('2018-12-01'), true);
    eq('MX verkiezingsdagen vóór 2024', [2000, 2003, 2006, 2009, 2012, 2015, 2018, 2021]
      .map(year => dates(year).find(d => d.startsWith(`${year}-06`) || d.startsWith(`${year}-07`))).join(','), [
      '2000-07-02', '2003-07-06', '2006-07-02', '2009-07-05', '2012-07-01', '2015-06-07', '2018-07-01', '2021-06-06',
    ].join(','));
    eq('MX 2019, 2020, 2022, 2023: geen federale verkiezingen', [2019, 2020, 2022, 2023]
      .some(year => dates(year).some(d => d.startsWith(`${year}-06`) || d.startsWith(`${year}-07`))), false);
    eq('MX 2024: geen 1 december meer', dates(2024).includes('2024-12-01'), false);
    eq('MX 2005: vaste data vóór de hervorming van 2006', dates(2005).filter(d => d.startsWith('2005-02') || d.startsWith('2005-03') || d.startsWith('2005-11')).join(','),
      '2005-02-05,2005-03-21,2005-11-20');
    const obra2026 = dates(2026, 'OBRA').filter(date => !dates(2026).includes(date));
    eq('MX obra 2026: gebruikelijke vrije dagen in de bouw', obra2026.join(','), [
      '2026-04-02', '2026-04-03', '2026-05-03', '2026-11-02', '2026-12-12',
    ].join(','));
    eq('MX obra 2026: bevat ook alle wettelijke dagen', dates(2026).every(date => dates(2026, 'OBRA').includes(date)), true);
    const engine = new CalendarEngine({
      id: 'mx', name: 'Obra MX', description: '', workDays: [1, 2, 3, 4, 5, 6],
      workStartHour: 8, workEndHour: 17, hoursPerDay: 8, holidays: generateHolidays(mexico, 'OBRA', 2026, 2026),
    });
    eq('MX maandag 16 maart 2026 is vrij', engine.isWorkDay(parseDate('2026-03-16')), false);
    eq('MX zaterdag 12 december 2026 is vrij in de bouw', engine.isWorkDay(parseDate('2026-12-12')), false);
    eq('MX zaterdag 5 december 2026 is een werkdag', engine.isWorkDay(parseDate('2026-12-05')), true);
    const { generation } = materializeHolidays({ country: 'MX', region: 'OBRA', bouwvak: 'geen' }, 2026, 2027);
    eq('MX herkomst bewaart regio', JSON.stringify(generation),
      JSON.stringify({ ruleSetId: 'MX', region: 'OBRA', generatedFromYear: 2026, generatedToYear: 2027 }));
  }
}

const easterTable: Record<number, string> = {
  2000: '2000-04-23', 2021: '2021-04-04', 2024: '2024-03-31',
  2025: '2025-04-20', 2026: '2026-04-05', 2027: '2027-03-28',
};
for (const [y, want] of Object.entries(easterTable)) {
  eq(`easter ${y}`, formatDate(easterSunday(Number(y))), want);
}

eq('koningsdag 2025 (27/4=zo→26/4)', startOf(generateHolidays(NL_SET, undefined, 2025, 2025), 'Koningsdag'), '2025-04-26');
eq('koningsdag 2026 (27/4=ma)', startOf(generateHolidays(NL_SET, undefined, 2026, 2026), 'Koningsdag'), '2026-04-27');

eq('bevrijdingsdag 2025 aanwezig', has(generateHolidays(NL_SET, undefined, 2025, 2025), 'Bevrijdingsdag'), true);
eq('bevrijdingsdag 2026 afwezig', has(generateHolidays(NL_SET, undefined, 2026, 2026), 'Bevrijdingsdag'), false);
eq('bevrijdingsdag 2025 datum', startOf(generateHolidays(NL_SET, undefined, 2025, 2025), 'Bevrijdingsdag'), '2025-05-05');

{
  const kerst = generateHolidays(NL_SET, undefined, 2026, 2026).find((h) => h.name === 'Kerst');
  eq('kerst 2026 start', kerst?.startDate, '2026-12-25');
  eq('kerst 2026 eind (2-daags)', kerst?.endDate, '2026-12-26');
}

{
  const uk2022 = generateHolidays(UK_SET, 'EAW', 2022, 2022);
  eq("new year 2022 (za→ma)", startOf(uk2022, "New Year's Day"), '2022-01-03');
  const uk2021 = generateHolidays(UK_SET, 'EAW', 2021, 2021);
  eq('christmas 2021 (za→ma 27)', startOf(uk2021, 'Christmas Day'), '2021-12-27');
  eq('boxing 2021 (zo→di 28)', startOf(uk2021, 'Boxing Day'), '2021-12-28');
}

eq('buss- und bettag 2026 (SN)', startOf(generateHolidays(DE_SET, 'SN', 2026, 2026), 'Buß- und Bettag'), '2026-11-18');
eq('buss- und bettag landelijk afwezig', has(generateHolidays(DE_SET, undefined, 2026, 2026), 'Buß- und Bettag'), false);

{
  const uk = generateHolidays(UK_SET, 'EAW', 2026, 2026);
  eq('early may bank 2026 (1e ma)', startOf(uk, 'Early May bank holiday'), '2026-05-04');
  eq('spring bank 2026 (laatste ma)', startOf(uk, 'Spring bank holiday'), '2026-05-25');
}

eq('fronleichnam BY aanwezig', has(generateHolidays(DE_SET, 'BY', 2026, 2026), 'Fronleichnam'), true);
eq('fronleichnam BE afwezig', has(generateHolidays(DE_SET, 'BE', 2026, 2026), 'Fronleichnam'), false);

{
  const us = generateHolidays(US_SET, undefined, 2026, 2026);
  eq('us 2026 aantal', us.length, 11);
  eq('us mlk 2026 (3e ma jan)', startOf(us, 'Martin Luther King Jr. Day'), '2026-01-19');
  eq('us presidents 2026 (3e ma feb)', startOf(us, "Washington's Birthday (Presidents' Day)"), '2026-02-16');
  eq('us memorial 2026 (laatste ma mei)', startOf(us, 'Memorial Day'), '2026-05-25');
  eq('us juneteenth 2026 (vr)', startOf(us, 'Juneteenth'), '2026-06-19');
  eq('us independence 2026 (4/7=za→vr 3/7)', startOf(us, 'Independence Day'), '2026-07-03');
  eq('us labor 2026 (1e ma sep)', startOf(us, 'Labor Day'), '2026-09-07');
  eq('us columbus 2026 (2e ma okt)', startOf(us, 'Columbus Day'), '2026-10-12');
  eq('us veterans 2026 (11/11=wo)', startOf(us, 'Veterans Day'), '2026-11-11');
  eq('us thanksgiving 2026 (4e do nov)', startOf(us, 'Thanksgiving Day'), '2026-11-26');
  eq('us christmas 2026 (vr)', startOf(us, 'Christmas Day'), '2026-12-25');
}

{
  const us2021 = generateHolidays(US_SET, undefined, 2021, 2021);
  const newYears2021 = us2021.filter((h) => h.name === "New Year's Day").map((h) => h.startDate);
  eq('us new year 2021: 1/1/2021 (vr) en observed 31/12/2021', newYears2021.join(','), '2021-01-01,2021-12-31');
  const us2022 = generateHolidays(US_SET, undefined, 2022, 2022);
  eq('us new year 2022 afwezig (za→vorig jaar)', has(us2022, "New Year's Day"), false);
  eq('us juneteenth 2022 (zo→ma)', startOf(us2022, 'Juneteenth'), '2022-06-20');
  eq('us christmas 2022 (zo→ma)', startOf(us2022, 'Christmas Day'), '2022-12-26');
  eq('us 2022 aantal (New Year valt in 2021)', us2022.length, 10);
  const span = generateHolidays(US_SET, undefined, 2021, 2022);
  eq('us spanne nieuwjaar-dagen', span.filter((h) => h.name === "New Year's Day").length, 2);
}

{
  eq('us juneteenth 2020 afwezig', has(generateHolidays(US_SET, undefined, 2020, 2020), 'Juneteenth'), false);
  eq('us juneteenth 2021 (za→vr 18/6)', startOf(generateHolidays(US_SET, undefined, 2021, 2021), 'Juneteenth'), '2021-06-18');
  eq('us new year 2023 (zo→ma)', startOf(generateHolidays(US_SET, undefined, 2023, 2023), "New Year's Day"), '2023-01-02');
}

{
  const dates = (country: HolidayCountry, year: number) =>
    generateHolidays(HOLIDAY_SETS[country], undefined, year, year)
      .map(h => h.startDate === h.endDate ? h.startDate : `${h.startDate}/${h.endDate}`)
      .sort();
  const list = (xs: string[]) => xs.sort().join(',');
  eq('ES 2026', dates('ES', 2026).join(','), list([
    '2026-01-01', '2026-01-06', '2026-04-03', '2026-05-01', '2026-08-15', '2026-10-12',
    '2026-11-01', '2026-12-06', '2026-12-08', '2026-12-25',
  ]));
  eq('IT 2026', dates('IT', 2026).join(','), list([
    '2026-01-01', '2026-01-06', '2026-04-05/2026-04-06', '2026-04-25', '2026-05-01', '2026-06-02',
    '2026-08-15', '2026-10-04', '2026-11-01', '2026-12-08', '2026-12-25/2026-12-26',
  ]));
  eq('PL 2026', dates('PL', 2026).join(','), list([
    '2026-01-01', '2026-01-06', '2026-04-05/2026-04-06', '2026-05-01', '2026-05-03', '2026-05-24',
    '2026-06-04', '2026-08-15', '2026-11-01', '2026-11-11', '2026-12-24', '2026-12-25/2026-12-26',
  ]));
  eq('PT 2026', dates('PT', 2026).join(','), list([
    '2026-01-01', '2026-04-03', '2026-04-05', '2026-04-25', '2026-05-01', '2026-06-04', '2026-06-10',
    '2026-08-15', '2026-10-05', '2026-11-01', '2026-12-01', '2026-12-08', '2026-12-25',
  ]));
  eq('CZ 2026', dates('CZ', 2026).join(','), list([
    '2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-08', '2026-07-05', '2026-07-06',
    '2026-09-28', '2026-10-28', '2026-11-17', '2026-12-24', '2026-12-25/2026-12-26',
  ]));
  eq('SE 2026', dates('SE', 2026).join(','), list([
    '2026-01-01', '2026-01-06', '2026-04-03', '2026-04-05/2026-04-06', '2026-05-01', '2026-05-14',
    '2026-05-24', '2026-06-06', '2026-06-20', '2026-10-31', '2026-12-25/2026-12-26',
  ]));
  eq('DK 2026 (zonder Store bededag en Grundlovsdag)', dates('DK', 2026).join(','), list([
    '2026-01-01', '2026-04-02', '2026-04-03', '2026-04-05/2026-04-06', '2026-05-14', '2026-05-24',
    '2026-05-25', '2026-12-25/2026-12-26',
  ]));
  eq('NO 2026', dates('NO', 2026).join(','), list([
    '2026-01-01', '2026-04-02', '2026-04-03', '2026-04-05/2026-04-06', '2026-05-01', '2026-05-14',
    '2026-05-17', '2026-05-24', '2026-05-25', '2026-12-25/2026-12-26',
  ]));
  eq('FI 2026', dates('FI', 2026).join(','), list([
    '2026-01-01', '2026-01-06', '2026-04-03', '2026-04-05/2026-04-06', '2026-05-01', '2026-05-14',
    '2026-05-24', '2026-06-20', '2026-10-31', '2026-12-06', '2026-12-25/2026-12-26',
  ]));
}

{
  const se2027 = generateHolidays(HOLIDAY_SETS.SE, undefined, 2027, 2027);
  eq('SE midsommar 2027', startOf(se2027, 'Midsommardagen'), '2027-06-26');
  eq('SE alla helgons dag 2027', startOf(se2027, 'Alla helgons dag'), '2027-11-06');
  const fi2027 = generateHolidays(HOLIDAY_SETS.FI, undefined, 2027, 2027);
  eq('FI juhannuspäivä 2027', startOf(fi2027, 'Juhannuspäivä'), '2027-06-26');
  eq('FI pyhäinpäivä 2027', startOf(fi2027, 'Pyhäinpäivä'), '2027-11-06');
  const se2026 = generateHolidays(HOLIDAY_SETS.SE, undefined, 2026, 2026);
  eq('SE midsommar 2026 (20/6=za)', startOf(se2026, 'Midsommardagen'), '2026-06-20');
  eq('FI juhannuspäivä 2026 (20/6=za)', startOf(generateHolidays(HOLIDAY_SETS.FI, undefined, 2026, 2026), 'Juhannuspäivä'), '2026-06-20');
}

eq('DK store bededag 2023 aanwezig', startOf(generateHolidays(HOLIDAY_SETS.DK, undefined, 2023, 2023), 'Store bededag'), '2023-05-05');
eq('DK store bededag 2024 afwezig', has(generateHolidays(HOLIDAY_SETS.DK, undefined, 2024, 2024), 'Store bededag'), false);

eq('PL Trzech Króli 2010 afwezig', has(generateHolidays(HOLIDAY_SETS.PL, undefined, 2010, 2010), 'Trzech Króli'), false);
eq('PL Trzech Króli 2011 aanwezig', startOf(generateHolidays(HOLIDAY_SETS.PL, undefined, 2011, 2011), 'Trzech Króli'), '2011-01-06');
eq('SE nationaldag 2004 afwezig', has(generateHolidays(HOLIDAY_SETS.SE, undefined, 2004, 2004), 'Sveriges nationaldag'), false);
eq('SE nationaldag 2005 aanwezig', startOf(generateHolidays(HOLIDAY_SETS.SE, undefined, 2005, 2005), 'Sveriges nationaldag'), '2005-06-06');

eq('PL kerstavond 2024 afwezig', startOf(generateHolidays(HOLIDAY_SETS.PL, undefined, 2024, 2024), 'Wigilia Bożego Narodzenia'), null);
eq('PL kerstavond 2025 aanwezig', startOf(generateHolidays(HOLIDAY_SETS.PL, undefined, 2025, 2025), 'Wigilia Bożego Narodzenia'), '2025-12-24');
eq("IT San Francesco d'Assisi 2025 afwezig", startOf(generateHolidays(HOLIDAY_SETS.IT, undefined, 2025, 2025), "San Francesco d'Assisi"), null);
eq("IT San Francesco d'Assisi 2026 aanwezig", startOf(generateHolidays(HOLIDAY_SETS.IT, undefined, 2026, 2026), "San Francesco d'Assisi"), '2026-10-04');

const portugueseHolidayGap = [
  ['Corpo de Deus', '2012-06-07', '2016-05-26'],
  ['Implantação da República', '2012-10-05', '2016-10-05'],
  ['Todos os Santos', '2012-11-01', '2016-11-01'],
  ['Restauração da Independência', '2012-12-01', '2016-12-01'],
] as const;
for (const year of [2012, 2013, 2014, 2015, 2016]) {
  const holidays = generateHolidays(HOLIDAY_SETS.PT, undefined, year, year);
  for (const [name, date2012, date2016] of portugueseHolidayGap) {
    eq(`PT ${name} ${year}`, startOf(holidays, name), year === 2012 ? date2012 : year === 2016 ? date2016 : null);
  }
  eq(`PT Imaculada Conceição ${year}`, startOf(holidays, 'Imaculada Conceição'), `${year}-12-08`);
}

eq('SE tweede pinksterdag 2004 aanwezig', startOf(generateHolidays(HOLIDAY_SETS.SE, undefined, 2004, 2004), 'Annandag pingst'), '2004-05-31');
eq('SE tweede pinksterdag 2005 afwezig', startOf(generateHolidays(HOLIDAY_SETS.SE, undefined, 2005, 2005), 'Annandag pingst'), null);
eq('CZ Goede Vrijdag 2015 afwezig', startOf(generateHolidays(HOLIDAY_SETS.CZ, undefined, 2015, 2015), 'Velký pátek'), null);
eq('CZ Goede Vrijdag 2016 aanwezig', startOf(generateHolidays(HOLIDAY_SETS.CZ, undefined, 2016, 2016), 'Velký pátek'), '2016-03-25');
for (const country of ['DK', 'NO'] as const) {
  eq(`${country} Hemelvaart 2026`, startOf(generateHolidays(HOLIDAY_SETS[country], undefined, 2026, 2026), 'Kristi himmelfartsdag'), '2026-05-14');
}

eq('HOLIDAY_COUNTRIES = sleutels van HOLIDAY_SETS',
  [...HOLIDAY_COUNTRIES].sort().join(','), Object.keys(HOLIDAY_SETS).sort().join(','));
eq('aantal ondersteunde landen', HOLIDAY_COUNTRIES.length, 20);

const canada = Object.values(HOLIDAY_SETS).find(set => String(set.country) === 'CA');
eq('Canada beschikbaar in de feestdagengenerator', Boolean(canada), true);
if (canada) {
  const common = '01-01 04-03 07-01 09-07 12-25';
  const regional2026 = {
    AB: '02-16 05-18 10-12 11-11',
    BC: '02-16 05-18 08-03 09-30 10-12 11-11',
    MB: '02-16 05-18 09-30 10-12',
    NB: '02-16 08-03 11-11',
    NL: '11-11',
    NS: '02-16',
    NT: '05-18 06-21 08-03 09-30 10-12 11-11',
    NU: '05-18 07-09 08-03 09-30 10-12 11-11',
    ON: '02-16 05-18 10-12 12-26',
    PE: '02-16 09-30 11-11',
    QC: '05-18 06-24 10-12',
    SK: '02-16 05-18 08-03 10-12 11-11',
    YT: '05-18 06-21 08-17 09-30 10-12 11-11',
  };
  const dates = (region: string | undefined, year: number) =>
    generateHolidays(canada, region, year, year);
  eq('CA alle provincies en territoria', canada.regions?.map(r => r.id).sort().join(), Object.keys(regional2026).join());
  for (const [region, extra] of [...Object.entries(regional2026), [undefined, '05-18 09-30 10-12 11-11 12-28']] as const) {
    const result = dates(region, 2026);
    eq(`CA ${region ?? 'federaal'} 2026: alle datums en geen dubbelen`,
      result.map(h => h.startDate).sort().join(' '),
      `${common} ${extra}`.split(' ').sort().map(d => `2026-${d}`).join(' '));
    eq(`CA ${region ?? 'federaal'} 2026: eendaags`, result.every(h => h.startDate === h.endDate), true);
  }
  eq('CA-QC patriottendag', startOf(dates('QC', 2026), 'Journée nationale des patriotes'), '2026-05-18');
  eq('CA-NL Memorial Day', startOf(dates('NL', 2026), 'Memorial Day (Canada Day)'), '2026-07-01');
  eq('CA-ON Canada Day op zondag', startOf(dates('ON', 2029), 'Canada Day'), '2029-07-02');
  eq('CA-ON Canada Day op zaterdag', startOf(dates('ON', 2028), 'Canada Day'), '2028-07-01');
  eq('CA-federaal Canada Day op zaterdag', startOf(dates(undefined, 2028), 'Canada Day'), '2028-07-03');
  eq('CA-NS Canada Day op zondag vóór 2018', startOf(dates('NS', 2012), 'Canada Day'), '2012-07-02');
  eq('CA-NS Canada Day op zondag in 2018', startOf(dates('NS', 2018), 'Canada Day'), '2018-07-01');
  for (const [region, sunday, monday] of [
    ['NS', '2029-07-01', '2029-07-02'],
    ['QC', '2029-06-24', '2029-06-25'],
  ] as const) {
    const engine = new CalendarEngine({
      id: region, name: region, description: '', workDays: [1, 2, 3, 4, 5, 7],
      workStartHour: 8, workEndHour: 16, hoursPerDay: 8, holidays: dates(region, 2029),
    });
    eq(`CA-${region} zondag ${sunday} is vrij`, engine.isWorkDay(parseDate(sunday)), false);
    eq(`CA-${region} maandag ${monday} blijft een werkdag`, engine.isWorkDay(parseDate(monday)), true);
  }
  for (const [year, christmas, boxing] of [[2021, '27', '28'], [2022, '26', '27'], [2023, '25', '26']] as const) {
    eq(`CA-federaal Kerst ${year}`, startOf(dates(undefined, year), 'Christmas Day'), `${year}-12-${christmas}`);
    eq(`CA-federaal Boxing Day ${year}`, startOf(dates(undefined, year), 'Boxing Day'), `${year}-12-${boxing}`);
  }
  eq('CA-BC tweede maandag 2018', startOf(dates('BC', 2018), 'Family Day'), '2018-02-12');
  eq('CA-BC derde maandag 2019', startOf(dates('BC', 2019), 'Family Day'), '2019-02-18');
  for (const [region, year] of [[undefined, 2021], ['NT', 2022], ['NU', 2022], ['PE', 2022], ['BC', 2023], ['YT', 2023], ['MB', 2024]] as const) {
    eq(`CA ${region ?? 'federaal'} 30 september vóór invoering`, dates(region, year - 1).some(h => h.startDate === `${year - 1}-09-30`), false);
    eq(`CA ${region ?? 'federaal'} 30 september vanaf invoering`,
      dates(region, year).some(h => h.name === (region === 'MB' ? 'Orange Shirt Day' : 'National Day for Truth and Reconciliation')), true);
  }
  const { generation, holidays } = materializeHolidays({ country: canada.country, region: 'NU', bouwvak: 'geen' }, 2026, 2027);
  eq('CA herkomst bewaart regio en jaarspanne', JSON.stringify(generation),
    JSON.stringify({ ruleSetId: 'CA', region: 'NU', generatedFromYear: 2026, generatedToYear: 2027 }));
  eq('CA herkomst werkt voor meer dan één jaar', holidays.filter(h => h.name === 'Nunavut Day').map(h => h.startDate).join(), '2026-07-09,2027-07-09');
}

{
  const fallback = materializeHolidays({ country: 'NL', bouwvak: 'geen' }, 2026, 2026);
  for (const invalid of ['constructor', '__proto__', 'onbekend']) {
    try {
      const result = materializeHolidays({ country: 'NL', bouwvak: invalid as BouwvakChoice }, 2026, 2026);
      eq('ongeldige bouwvakregio ' + invalid + ' laat alleen de officiële feestdagen over',
        JSON.stringify(result.holidays), JSON.stringify(fallback.holidays));
      eq('ongeldige bouwvakregio ' + invalid + ' wordt geen generatie-instelling', result.generation?.breakChoice, undefined);
    } catch (error) {
      diffs.push('ongeldige bouwvakregio ' + invalid + ' breekt generatie af: ' + String(error));
    }
  }
  for (const [region, label, start] of [
    ['noord', 'Bouwvak (Noord)', '2026-07-20'],
    ['midden', 'Bouwvak (Midden)', '2026-08-03'],
    ['zuid', 'Bouwvak (Zuid)', '2026-07-27'],
  ] as const) {
    const result = materializeHolidays({ country: 'NL', bouwvak: region }, 2026, 2026);
    eq(region + ' genereert het bouwvak', startOf(result.holidays, label), start);
    eq(region + ' bewaart de bouwvakregio', result.generation?.breakChoice, region);
  }
}

if (diffs.length === 0) {
  console.log('OK  holidays-check: alle checks groen');
  checkVoltooid();
  process.exit(0);
} else {
  console.log(`XX  holidays-check: ${diffs.length} afwijking(en)`);
  for (const d of diffs) console.log(`   - ${d}`);
  process.exit(1);
}
