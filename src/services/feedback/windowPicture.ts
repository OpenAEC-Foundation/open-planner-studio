export interface WindowPicture {
  dataUrl: string;
  data: string;
  width: number;
  height: number;
}

export async function windowPicture(leaveOut?: string): Promise<WindowPicture> {
  const { domToCanvas } = await import('modern-screenshot');
  const canvas = await domToCanvas(document.getElementById('root') ?? document.body, leaveOut === undefined ? {} : {
    filter: (node) => !(node instanceof HTMLElement && node.closest(leaveOut) !== null),
  });
  const dataUrl = canvas.toDataURL('image/png');
  return { dataUrl, data: dataUrl.slice(dataUrl.indexOf(',') + 1), width: canvas.width, height: canvas.height };
}
