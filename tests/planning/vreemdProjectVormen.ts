import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'latin1');
export const g = (tag: string) => `${tag}${'0'.repeat(22)}`.slice(0, 22);
export const before = (t: string, prefix: string, lines: readonly string[]) => {
  const at = t.indexOf(`\n${prefix}`);
  if (at < 0) throw new Error(`regel ontbreekt: ${prefix}`);
  return `${t.slice(0, at + 1)}${lines.join('\n')}\n${t.slice(at + 1)}`;
};
export const atEnd = (t: string, lines: readonly string[]) => t.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, `${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`);
export const replace = (t: string, from: string, to: string) => {
  if (!t.includes(from)) throw new Error(`regel ontbreekt: ${from}`);
  return t.replace(from, to);
};

export const VREEMDE_CREATED_AT = '2001-01-01T00:00:00.000Z';

export function vreemdProject(base: number, naam: string, history: string): string[] {
  const id = (k: number) => `#${base + k}`;
  return [
    `${id(0)}=IFCPROJECT('${g(`0P${base}`)}',${history},'${naam}',$,$,$,$,$,$);`,
    `${id(1)}=IFCPROPERTYSINGLEVALUE('CreatedAt',$,IFCTEXT('${VREEMDE_CREATED_AT}'),$);`,
    `${id(2)}=IFCPROPERTYSINGLEVALUE('InternalProjectId',$,IFCTEXT('proj-vreemd${base}'),$);`,
    `${id(3)}=IFCPROPERTYSINGLEVALUE('wbsAutoNumber',$,IFCBOOLEAN(.F.),$);`,
    `${id(4)}=IFCPROPERTYSET('${g(`0S${base}`)}',${history},'OPS_ProjectSettings',$,(${id(1)},${id(2)},${id(3)}));`,
    `${id(5)}=IFCRELDEFINESBYPROPERTIES('${g(`0R${base}`)}',${history},$,$,(${id(0)}),${id(4)});`,
    `${id(6)}=IFCPROPERTYSINGLEVALUE('TimeModel',$,IFCLABEL('MINUTES-0'),$);`,
    `${id(7)}=IFCPROPERTYSET('${g(`0T${base}`)}',${history},'OPS_Project',$,(${id(6)}));`,
    `${id(8)}=IFCRELDEFINESBYPROPERTIES('${g(`0U${base}`)}',${history},$,$,(${id(0)}),${id(7)});`,
  ];
}

export function andereOpsHistorie(base: number): { history: string; lines: string[] } {
  const id = (k: number) => `#${base + k}`;
  return {
    history: id(5),
    lines: [
      `${id(0)}=IFCPERSON($,'Andere planner',$,$,$,$,$,$);`,
      `${id(1)}=IFCORGANIZATION($,'Ander bureau',$,$,$);`,
      `${id(2)}=IFCPERSONANDORGANIZATION(${id(0)},${id(1)},$);`,
      `${id(3)}=IFCORGANIZATION($,'OpenAEC Foundation',$,$,$);`,
      `${id(4)}=IFCAPPLICATION(${id(3)},'0.2','Open Planner Studio','OPS');`,
      `${id(5)}=IFCOWNERHISTORY(${id(2)},${id(4)},$,.NOCHANGE.,$,$,$,1700000000);`,
      `${id(6)}=IFCSIMPLEPROPERTYTEMPLATE('${g(`0V${base}`)}',${id(5)},'Vreemd veld',$,.P_SINGLEVALUE.,'IfcText',$,$,$,$,$,.READWRITE.);`,
      `${id(7)}=IFCPROPERTYSETTEMPLATE('${g(`0W${base}`)}',${id(5)},'OPS_CustomFields',$,.PSET_OCCURRENCEDRIVEN.,'IfcTask',(${id(6)}));`,
    ],
  };
}

export function declaresTemplates(id: number, history: string, project: number, template: number): string {
  return `#${id}=IFCRELDECLARES('${g(`0D${id}`)}',${history},$,$,#${project},(#${template}));`;
}

const zuidas = read('public/examples/03-kantoorgebouw-zuidas.ifc');
export const ZUIDAS_ZONDER_DATUMS = replace(replace(replace(zuidas,
  "#559=IFCPROPERTYSET('1kIWLgiBA70hfWb_3wu1dL',#6,'OPS_ProjectSettings',$,(#551,#552,#553,#554,#555,#556,#557,#558));",
  "#559=IFCPROPERTYSET('1kIWLgiBA70hfWb_3wu1dL',#6,'OPS_ProjectSettings',$,(#551,#552,#553,#554,#555,#558));"),
"#556=IFCPROPERTYSINGLEVALUE('CreatedAt',$,IFCTEXT('2026-10-26T11:31:14.972Z'),$);\n", ''),
"#557=IFCPROPERTYSINGLEVALUE('ModifiedAt',$,IFCTEXT('2026-10-26T11:31:14.974Z'),$);\n", '');

export interface VreemdProjectVorm {
  readonly label: string;
  readonly src: string;
  readonly eigen: number;
  readonly vreemd: readonly string[];
  readonly klassen: Readonly<Record<string, 'P' | 'C' | 'A' | 'V'>>;
  readonly naam: string;
  readonly vlagUit: boolean;
}

const zuidasVorm = (label: string, src: string, vreemd: readonly string[], klassen: VreemdProjectVorm['klassen']): VreemdProjectVorm =>
  ({ label, src, eigen: 13, vreemd, klassen, naam: 'Zuidas Office Building', vlagUit: true });

const eersteVreemd = vreemdProject(90001, 'Unrelated title', '$');
const tweedeOps = andereOpsHistorie(90101);
const tweedeVreemd = [...tweedeOps.lines, ...vreemdProject(90111, 'Andere planning', tweedeOps.history),
  declaresTemplates(90121, tweedeOps.history, 90111, 90108)];
const vreemdVeldOpEigenTaak = [
  "#90131=IFCPROPERTYSINGLEVALUE('Vreemd veld',$,IFCTEXT('waarde'),$);",
  `#90132=IFCPROPERTYSET('${g('0F90132')}',#6,'OPS_CustomFields',$,(#90131));`,
  `#90133=IFCRELDEFINESBYPROPERTIES('${g('0G90133')}',#6,$,$,(#52),#90132);`,
];
const losseHistorie = "#90030=IFCOWNERHISTORY(#3,#5,$,.NOCHANGE.,$,$,$,1793014275);";
const bonsai = read('tests/fixtures/ifc-foreign/bonsai-4d.ifc');
const modelHistorie = [
  "#90201=IFCAPPLICATION(#2,'1.0','Corpus modelleur','CorpusModel');",
  '#90202=IFCOWNERHISTORY(#3,#90201,.READWRITE.,.ADDED.,1767268800,#3,#90201,1767268800);',
];
const model = read('tests/fixtures/ifc-foreign/model-ifc4x3.ifc');
const losseVreemdePset = [
  `#90401=IFCPROJECT('${g('0P90401')}',$,'Vreemde titel',$,$,$,$,$,$);`,
  "#90402=IFCPROPERTYSINGLEVALUE('Kleur',$,IFCLABEL('rood'),$);",
  `#90403=IFCPROPERTYSET('${g('0S90403')}',#6,'Pset_Vreemd',$,(#90402));`,
  `#90404=IFCRELDEFINESBYPROPERTIES('${g('0R90404')}',#6,$,$,(#90401),#90403);`,
];

const vreemdeInstellingenOnderWerkplan = [
  `#90801=IFCPROJECT('${g('0P90801')}',$,'Andere titel',$,$,$,$,$,$);`,
  "#90802=IFCPROPERTYSINGLEVALUE('wbsAutoNumber',$,IFCBOOLEAN(.F.),$);",
  `#90803=IFCPROPERTYSET('${g('0S90803')}',#6,'OPS_ProjectSettings',$,(#90802));`,
  `#90804=IFCRELDEFINESBYPROPERTIES('${g('0R90804')}',#6,$,$,(#90801),#90803);`,
];
const andereHistorie = (t: string) => replace(t, "#13=IFCPROJECT('0itlf59ONz3KgP0hzKFUFj',#6,", "#13=IFCPROJECT('0itlf59ONz3KgP0hzKFUFj',#90030,");

export const VREEMD_PROJECT_VORMEN: readonly VreemdProjectVorm[] = [
  zuidasVorm('vreemd project vóór het eigen (knownbug 2920)', before(ZUIDAS_ZONDER_DATUMS, '#13=', eersteVreemd), eersteVreemd,
    { 90001: 'V', 90005: 'V', 90006: 'V', 90009: 'V', 13: 'P', 559: 'P' }),
  zuidasVorm('vreemd project na het eigen', atEnd(ZUIDAS_ZONDER_DATUMS, eersteVreemd), eersteVreemd,
    { 90001: 'V', 90005: 'V', 90006: 'V', 90009: 'V', 13: 'P', 559: 'P' }),
  zuidasVorm('twee vreemde projecten vóór het eigen, één van een andere planner', before(ZUIDAS_ZONDER_DATUMS, '#13=', [...eersteVreemd, ...tweedeVreemd]),
    [...eersteVreemd, ...tweedeVreemd],
    { 90001: 'V', 90005: 'V', 90111: 'V', 90115: 'V', 90116: 'V', 90121: 'V', 90108: 'V', 13: 'P', 559: 'P' }),
  zuidasVorm('waarde van een veld uit het sjabloon van een andere planner op een eigen taak',
    before(ZUIDAS_ZONDER_DATUMS, '#13=', [...eersteVreemd, ...tweedeVreemd, ...vreemdVeldOpEigenTaak]),
    [...eersteVreemd, ...tweedeVreemd, ...vreemdVeldOpEigenTaak],
    { 90108: 'V', 90121: 'V', 90131: 'V', 90132: 'P', 90133: 'P', 13: 'P', 52: 'P' }),
  zuidasVorm('eigen project met een andere owner history dan het werkplan, vreemd project ervóór',
    before(andereHistorie(ZUIDAS_ZONDER_DATUMS), '#13=', [losseHistorie, ...eersteVreemd]),
    eersteVreemd, { 90001: 'V', 90005: 'V', 13: 'C', 559: 'P' }),
  zuidasVorm('vreemd project vóór het eigen met een losse pset onder de owner history van het werkplan',
    before(ZUIDAS_ZONDER_DATUMS, '#13=', losseVreemdePset), losseVreemdePset, { 90401: 'V', 13: 'P', 559: 'P' }),
  zuidasVorm('eigen project met een andere owner history, vreemd project ervóór met een losse pset onder de owner history van het werkplan',
    before(andereHistorie(ZUIDAS_ZONDER_DATUMS), '#13=', [losseHistorie, ...losseVreemdePset]), [losseHistorie, ...losseVreemdePset],
    { 90401: 'V', 559: 'P' }),
  zuidasVorm('vreemd project ervóór met eigen projectinstellingen onder de owner history van het werkplan',
    before(ZUIDAS_ZONDER_DATUMS, '#13=', vreemdeInstellingenOnderWerkplan), vreemdeInstellingenOnderWerkplan,
    { 90801: 'V', 13: 'P', 559: 'P' }),
  {
    label: 'Bonsai-planning: het project dat het werkplan verklaart, een ander model ervóór',
    src: before(bonsai, '#6=', [...modelHistorie, ...vreemdProject(90211, 'Ander model', '#90202')]),
    eigen: 6, vreemd: [...modelHistorie, ...vreemdProject(90211, 'Ander model', '#90202')],
    klassen: { 90211: 'V', 90215: 'V', 90216: 'V' }, naam: 'Proj', vlagUit: false,
  },
  {
    label: 'model zonder planning met twee projecten',
    src: atEnd(model, ["#90301=IFCPROJECT('0Tweede0model000000000',#5,'Tweede model',$,$,$,$,$,$);"]),
    eigen: 6, vreemd: ["#90301=IFCPROJECT('0Tweede0model000000000',#5,'Tweede model',$,$,$,$,$,$);"],
    klassen: { 90301: 'V', 6: 'V' }, naam: 'Model', vlagUit: false,
  },
];

export const VOORLOOPNULLEN = atEnd(ZUIDAS_ZONDER_DATUMS.replace(/#13(?=[=,)])/g, '#0013'),
  ["#90731=IFCPOSTALADDRESS($,$,$,$,('Straat 1'),$,'Amsterdam',$,'1000AA','NL');"]);
export const TWEEDE_DATASECTIE = ZUIDAS_ZONDER_DATUMS.replace(/ENDSEC;\s*END-ISO-10303-21;\s*$/, [
  'ENDSEC;', 'DATA;', `#90741=IFCPROJECT('${g('0P90741')}',$,'Tweede sectie',$,$,$,$,$,$);`,
  `#90742=IFCRELDECLARES('${g('0D90742')}',$,$,$,#90741,(#46));`, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n'));
export const TWEE_GELIJKE_PROJECTEN = before(ZUIDAS_ZONDER_DATUMS, '#13=',
  [`#90751=IFCPROJECT('${g('0P90751')}',#6,'Tweede eigen titel',$,$,$,$,$,$);`]);

export const PROJECTKEUZE: readonly { readonly label: string; readonly src: string; readonly eigen: string }[] = [
  { label: 'project-id met voorloopnullen', src: VOORLOOPNULLEN, eigen: '13' },
  { label: 'tweede datasectie met een project dat het werkplan verklaart', src: TWEEDE_DATASECTIE, eigen: '13' },
  { label: 'twee projecten met de owner history van het werkplan', src: TWEE_GELIJKE_PROJECTEN, eigen: '90751' },
];
