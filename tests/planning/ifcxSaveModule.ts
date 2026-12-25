import { readFileSync } from 'node:fs';
import { provideIfcxSaveModule } from '@/services/ifc/ifcx/ifcxSave';

provideIfcxSaveModule(async () => readFileSync('src/services/ifc/ifcx/vendor/ifcx-save.wasm'));
