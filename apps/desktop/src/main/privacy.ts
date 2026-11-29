// Settings → Privacy → "Delete all local data". Removes everything this app
// has stored on this machine: chats, notebooks, saved queries, saved
// connections, API keys and preferences, plus any quarantined or backup
// copies of those files.
import { readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { userDataPath } from './appPaths';
import { deleteChat, listChats } from './db/chats';
import { deleteBook, flushBooks, listBooks } from './db/books';
import { deleteConnection, disconnectFromDb, listConnections } from './db/connections';
import { deleteSavedQuery, listSavedQueries } from './db/savedQueries';
import { resetAiSettings } from './ai/aiSettings';
import { resetAppSettings } from './appSettings';
import { setPythonPathOverride } from './python/settings';
import { stopKernelGateway } from './notebook/kernelGateway';

export async function deleteAllLocalData(): Promise<void> {
  stopKernelGateway();
  for (const conn of await listConnections()) {
    await disconnectFromDb(conn.id).catch(() => {});
    await deleteConnection(conn.id);
  }
  for (const chat of await listChats()) await deleteChat(chat.id);
  for (const query of await listSavedQueries()) await deleteSavedQuery(query.id);
  for (const book of [...listBooks()]) deleteBook(book.id);
  await flushBooks();
  await resetAiSettings();
  await resetAppSettings();
  await setPythonPathOverride(null);

  const dir = userDataPath();
  if (dir === null) return;
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    if (name.includes('.corrupt-') || name.endsWith('.tmp') || name === 'books.pre-kind-backup.json') {
      await unlink(join(dir, name)).catch(() => {});
    }
  }
}
