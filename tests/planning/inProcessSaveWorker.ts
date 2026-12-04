// De opslagworker als dubbel in dit proces (#804 stap 4 en 5), voor `check-save-worker.ts` en `check-ifc-document-save.ts`.
// Hij draait de echte handler en verstuurt berichten zoals een browser: een kopie (`structuredClone`), en wat in de
// overdrachtslijst staat, is daarna aan de kant van de afzender leeg. Zo is te zien wat gekopieerd en wat overgedragen
// wordt. De handler laadt pas bij het eerste antwoord, na de kale browseromgeving van de proef.
import type { IfcSaveRequest, IfcSaveResponse, IfcSaveWorkerRequest } from '@/services/ifc/saveWorker/ifcSaveProtocol';
import { WorkerMirrors } from '@/services/ifc/saveWorker/writerInputMirror';
import type { IfcSaveWorkerPort } from '@/services/ifc/saveWorker/ifcSaveWorker';
import type { IfcSaveJob } from '@/state/prepareIfcOutput';
import type { IFCWriteInput } from '@/state/ifcSaveInput';

/** `auto`: meldt `started` en antwoordt met de echte handler. `manual`: de proef bepaalt. `silent`: start nooit. */
export class InProcessWorker implements IfcSaveWorkerPort {
  onmessage: Worker['onmessage'] = null;
  onerror: Worker['onerror'] = null;
  onmessageerror: Worker['onmessageerror'] = null;
  readonly requests: IfcSaveRequest[] = [];
  readonly mirrorRequests: Exclude<IfcSaveWorkerRequest, { readonly id: number }>[] = [];
  readonly jobs: IfcSaveJob[] = [];
  readonly mirrors = new WorkerMirrors();
  /** De buffers die de worker teruggaf, zoals hij ze daarna nog ziet (overgedragen = leeg). */
  readonly sentBack: Uint8Array[] = [];
  terminated = false;
  private startedSent = false;
  private applied = 0;
  private readonly mirrorsBefore: number[] = [];
  constructor(private readonly mode: 'auto' | 'manual' | 'silent' = 'auto') {}
  postMessage(message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
    const transfer = Array.isArray(options) ? options : options?.transfer ?? [];
    const request = structuredClone(message as IfcSaveWorkerRequest, { transfer });
    if (!('id' in request)) {
      this.mirrorRequests.push(request);
      if (this.mode === 'auto') setTimeout(() => { this.start(); void this.mirror(request); }, 0);
      return;
    }
    this.mirrorsBefore.push(this.mirrorRequests.length);
    this.requests.push(request as IfcSaveRequest);
    if (this.mode === 'auto') setTimeout(() => { this.start(); void this.answer(this.requests.length - 1); }, 0);
  }
  async mirror(request: Exclude<IfcSaveWorkerRequest, { readonly id: number }>) {
    await this.applyMirrors(this.mirrorRequests.indexOf(request) + 1);
  }
  private async applyMirrors(upTo: number) {
    const { handleIfcMirrorRequest } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
    while (this.applied < upTo && !this.terminated) handleIfcMirrorRequest(this.mirrorRequests[this.applied++]!, this.mirrors);
  }
  start() {
    if (this.startedSent || this.terminated) return;
    this.startedSent = true;
    this.emit({ started: true });
  }
  async answer(index: number) {
    await this.applyMirrors(this.mirrorsBefore[index]!);
    const { handleIfcSaveComparisonRequest, handleIfcSaveRequest } = await import('@/services/ifc/saveWorker/ifcSaveProtocol');
    const request = this.requests[index]!;
    const thin = request.job && 'openingSha256' in request.job ? request.job : undefined;
    const rawSource = thin && this.mirrors.get(thin.document)?.mergeSourceScan?.authenticatedSource;
    const { response, transfer } = thin ? await handleIfcSaveRequest(request, this.mirrors, true)
      : typeof __OPS_IFC_MERGE_COMPARISON__ !== 'undefined' && __OPS_IFC_MERGE_COMPARISON__
        ? await handleIfcSaveComparisonRequest(request, this.mirrors) : await handleIfcSaveRequest(request, this.mirrors);
    if ('job' in request && !('mirrorMissing' in response)) {
      if (thin && rawSource) this.jobs.push({ kind: 'merge', checkRename: true, input: thin.input, source: rawSource });
      else if (!thin) this.jobs.push(await this.jobOf(request.job));
    }
    if (this.terminated) return;
    const views = 'result' in response && response.result.kind !== 'merge-unchanged'
      ? response.result.kind === 'merge' ? [response.result.prepared.bytes] : [response.result.bytes] : [];
    const delivered = structuredClone(response, { transfer });
    this.sentBack.push(...views);
    this.emit(delivered);
  }
  private async jobOf(wire: IfcSaveRequest['job']): Promise<IfcSaveJob> {
    if ('source' in wire) return wire;
    if (wire.kind === 'merge') throw new Error('Een dunne aanvraag moet haar bron vóór de opslag bewaren');
    const { delta, document, ...rest } = wire;
    const { applyInputDelta } = await import('@/services/ifc/saveWorker/writerInputMirror');
    const input = document === undefined ? applyInputDelta(null, delta).input : this.mirrors.get(document)!.input;
    return { ...rest, input: { ...(input as IFCWriteInput) } };
  }
  emit(data: IfcSaveResponse) {
    this.onmessage?.call(this as unknown as Worker, { data } as MessageEvent<IfcSaveResponse>);
  }
  fail(message: string) {
    this.onerror?.call(this as unknown as Worker, { message, preventDefault: () => undefined } as ErrorEvent);
  }
  terminate() { this.terminated = true; }
}
