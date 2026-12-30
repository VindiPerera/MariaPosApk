import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { randomUUID } from 'expo-crypto';

const MAX_EDGE = 640; // same size as the desktop
const folder = () => new Directory(Paths.document, 'product_images');

/** Only the file name is stored in the database, because the app's folder can move after an update. */
export const imageUri = (name: string | null) => (name ? new File(folder(), name).uri : null);

/** Shrinks a photo, copies it into the app and returns its file name. */
export async function importImage(uri: string, width: number, height: number): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > MAX_EDGE) context.resize(width >= height ? { width: MAX_EDGE } : { height: MAX_EDGE });
  const image = await context.renderAsync();
  const result = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
  const target = folder();
  if (!target.exists) target.create({ intermediates: true });
  const name = `${randomUUID()}.jpg`;
  await new File(result.uri).move(new File(target, name));
  return name;
}

/** Photo names in a backup come from outside the app, so anything that is not a plain file name is refused. */
const isPhotoName = (name: string) => /^[\w-]+\.jpg$/i.test(name);

export async function readPhoto(name: string): Promise<Uint8Array | null> {
  const file = isPhotoName(name) ? new File(folder(), name) : null;
  return file?.exists ? file.bytes() : null;
}

export async function savePhoto(name: string, data: Uint8Array): Promise<void> {
  if (!isPhotoName(name)) return;
  const target = folder();
  if (!target.exists) target.create({ intermediates: true });
  await new File(target, name).write(data);
}

/** A leftover photo does no harm, so a failure here is ignored. */
export function deleteImage(name: string | null) {
  if (!name) return;
  try {
    const file = new File(folder(), name);
    if (file.exists) file.delete();
  } catch {}
}
