import {
  fieldOptions,
  type FieldCatalogCtx,
} from '@/components/viewControls/fieldCatalog';
import { groupFieldList } from '@/engine/view/fieldLists';
import { effectiveBarColorSelection, isBarColorCandidate } from '@/engine/view/barColorCategories';
import type { BarColorSelection } from '@/types/barColor';

export function barColorFieldOptions(ctx: FieldCatalogCtx) {
  return fieldOptions(groupFieldList(ctx).filter(isBarColorCandidate), ctx);
}

export function effectiveBarColorControl(selection: BarColorSelection, ctx: FieldCatalogCtx) {
  return effectiveBarColorSelection(selection, ctx);
}
