import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function createJsonStore(root, name, empty) {
  const filename = join(root, name);
  let writes = Promise.resolve();

  async function read() {
    try {
      return JSON.parse(await readFile(filename, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return empty();
    }
  }

  function update(change) {
    const result = writes.then(async () => {
      const store = await read();
      const returned = await change(store);
      await mkdir(root, { recursive: true, mode: 0o700 });
      await writeFile(`${filename}.tmp`, JSON.stringify(store, null, 2), { mode: 0o600 });
      await rename(`${filename}.tmp`, filename);
      return returned;
    });
    writes = result.catch(() => {});
    return result;
  }

  return { read, update };
}
