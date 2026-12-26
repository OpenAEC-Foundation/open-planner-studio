export interface ExampleEntry {
  file: string;
  name: string;
  description: string;
  category?: 'showcase' | 'basic';
  tags?: string[];
}

async function fetched(path: string): Promise<Response> {
  const res = await fetch(`${import.meta.env.BASE_URL}examples/${path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res;
}

export async function exampleList(): Promise<ExampleEntry[]> {
  const { examples } = await (await fetched('manifest.json')).json() as { examples?: ExampleEntry[] };
  return Array.isArray(examples) ? examples : [];
}

export async function exampleText(file: string): Promise<string> {
  return (await fetched(file)).text();
}
