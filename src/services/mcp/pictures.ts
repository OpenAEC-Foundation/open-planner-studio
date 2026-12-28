import type { CommandPicture } from '@/commands/command';
import { isRecord } from '@/utils/guards';

export function withoutPictures(answer: unknown): { rest: unknown; pictures: CommandPicture[] } {
  const pictures: CommandPicture[] = [];
  const strip = (value: unknown): unknown => {
    if (!isRecord(value) || !('image' in value)) return value;
    const { image, ...rest } = value;
    pictures.push(image as CommandPicture);
    return rest;
  };
  if (Array.isArray(answer)) return { rest: answer.map(strip), pictures };
  const own = strip(answer);
  const rest = isRecord(own) && Array.isArray(own.results) ? { ...own, results: own.results.map(strip) } : own;
  return { rest, pictures };
}
