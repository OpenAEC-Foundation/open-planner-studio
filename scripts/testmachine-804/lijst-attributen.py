#!/usr/bin/env python3
"""Geordende attributen per entiteit, uit de EXPRESS-schema's van buildingSMART zoals IfcOpenShell ze meelevert.

    ~/.local/share/ops-ifcos-venv/bin/python -I scripts/testmachine-804/lijst-attributen.py > scripts/testmachine-804/lijstAttributen.generated.ts

Een attribuut is geordend als zijn buitenste aggregaat een LIST of ARRAY is; SET en BAG zijn ongeordend.
Per schema en per entiteit staan de STEP-posities (vanaf 0, supertypen eerst) van de geordende attributen.
IfcOpenShell 0.9 kent IFC4X3 (zonder ADD2) niet; orakel 2 gebruikt daarvoor de tabel van IFC4X3_ADD2.
"""
import sys
import ifcopenshell.ifcopenshell_wrapper as w

SCHEMAS = ['IFC2X3', 'IFC4', 'IFC4X3_ADD2']


def buitenste(t):
    while isinstance(t, w.named_type):
        d = t.declared_type()
        if isinstance(d, w.type_declaration):
            t = d.declared_type()
        else:
            return None
    return t if isinstance(t, w.aggregation_type) else None


def bevat_lijst(t):
    while isinstance(t, w.named_type) and isinstance(t.declared_type(), w.type_declaration):
        t = t.declared_type().declared_type()
    if isinstance(t, w.aggregation_type):
        return t.type_of_aggregation_string().upper() in ('LIST', 'ARRAY') or bevat_lijst(t.type_of_element())
    return False


def tabel(naam):
    schema = w.schema_by_name(naam)
    uit = {}
    for ent in sorted(schema.entities(), key=lambda e: e.name().upper()):
        posities = []
        for pos, attr in enumerate(ent.all_attributes()):
            agg = buitenste(attr.type_of_attribute())
            if agg is None:
                continue
            soort = agg.type_of_aggregation_string().upper()
            if soort in ('LIST', 'ARRAY'):
                posities.append(pos)
            elif bevat_lijst(agg.type_of_element()):
                print(f'{naam} {ent.name()}.{attr.name()}: {soort} met een geordend aggregaat erin', file=sys.stderr)
        if posities:
            uit[ent.name().upper()] = posities
    return uit


regels = ['export const LIJST_ATTRIBUTEN: Readonly<Record<string, Readonly<Record<string, readonly number[]>>>> = {']
for naam in SCHEMAS:
    regels.append(f'  {naam}: {{')
    for ent, posities in tabel(naam).items():
        regels.append(f"    {ent}: [{', '.join(str(p) for p in posities)}],")
    regels.append('  },')
regels.append('};')
print('\n'.join(regels))
