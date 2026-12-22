import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openFileDialog } from '@/services/fileAccess';
import { binaryExtensions, readFormatForFile } from '@/services/formatRegistry';
import { isBuildingModelRefusal } from '@/services/ifc/ifcErrors';
import { isMultiDocumentImport } from '@/services/importTypes';
import { logoDataUrl } from '@/services/houseStyle/logoImport';
import { contactFooterLines, isEmptyHouseStyle, parseHouseStyle, sameHouseStyle, type HouseStyle } from '@/utils/houseStyle';

type Preview = { name: string; style: HouseStyle };
type ImportStatus = 'reading' | 'noStyle' | 'unreadableStyle';

async function chooseHouseStyle(): Promise<Preview | null> {
  const options = { fingerprintIfc: true, preferProjectOwner: true };
  const file = await openFileDialog([{ name: 'IFC / IFCX', extensions: ['ifc', 'ifcx'] }], { binaryExtensions: binaryExtensions(options) });
  if (!file) return null;
  if (!/\.ifcx?$/i.test(file.name)) throw new Error('IFC / IFCX');
  const format = readFormatForFile(file.name);
  const input = { name: file.name, text: file.content, bytes: file.bytes };
  const parsed = await format.read(input, undefined, options).catch(error => {
    if (format.id !== 'ifc' || !isBuildingModelRefusal(error)) throw error;
    return format.read(input, undefined, { ...options, ifcBytes: true });
  });
  if (isMultiDocumentImport(parsed)) throw new Error('IFC / IFCX');
  const style = parseHouseStyle(parsed.project) ?? {};
  if (style.logo) {
    const image = new Image();
    image.src = logoDataUrl(style.logo);
    await image.decode();
  }
  return { name: file.name, style };
}

export function HouseStyleImport({ current, onApply }: {
  current: HouseStyle;
  onApply: (style: HouseStyle) => void;
}) {
  const { t } = useTranslation('common');
  const trigger = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const pick = async () => {
    setStatus('reading');
    setPreview(null);
    try {
      const result = await chooseHouseStyle();
      if (result && isEmptyHouseStyle(result.style)) {
        setStatus('noStyle');
      } else {
        setStatus(null);
        setPreview(result);
      }
    } catch {
      setStatus('unreadableStyle');
    }
  };
  const dismiss = () => {
    setPreview(null);
    trigger.current?.focus();
  };
  const style = preview?.style;
  const same = style && sameHouseStyle(style, current);
  const lines = contactFooterLines(undefined, style?.contact);
  return (
    <div className="flex flex-col items-start gap-2 min-w-0" data-ops-house-style-import>
      <button ref={trigger} type="button" className="ops-textlink" title={t('houseStyle.copyFromHint')}
        onClick={() => void pick()} disabled={status === 'reading'} data-ops-house-style-pick>
        {t('houseStyle.copyFrom')}
      </button>
      {status && <span role="status" className="text-body text-text-secondary">{t(`houseStyle.${status}`)}</span>}
      {preview && style && (
        <div className="flex flex-col gap-2 w-full min-w-0 p-3 border border-border rounded-md bg-surface text-body leading-4 [overflow-wrap:anywhere]"
          data-ops-house-style-preview>
          <div className="text-text-secondary" dir="auto">{preview.name}</div>
          <div className="flex items-center gap-3">
            {style.logo
              ? <img src={logoDataUrl(style.logo)} alt={t('houseStyle.logo')} className="max-w-20 max-h-11 object-contain p-1 bg-white rounded-sm" />
              : <span className="text-text-secondary">{t('houseStyle.noLogo')}</span>}
            <strong dir="auto">{style.company || '—'}</strong>
          </div>
          {lines.length ? lines.map((line, i) => <div key={i} dir="auto">{line}</div>) : <div>{t('houseStyle.noContact')}</div>}
          <span className="text-text-secondary">{t(same ? 'houseStyle.sameStyle' : 'houseStyle.replaceHint')}</span>
          <div className="flex flex-wrap gap-2">
            {!same && <button type="button" className="btn btn--primary btn--sm" data-ops-house-style-replace
              onClick={() => { onApply(style); dismiss(); }}>{t('houseStyle.replace')}</button>}
            <button type="button" className="btn btn--secondary btn--sm" onClick={dismiss}>{t(same ? 'close' : 'cancel')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
