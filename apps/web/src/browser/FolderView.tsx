import type { Item } from '@cloudbox/shared';
import type { SubmitEvent } from 'react';
import { useState } from 'react';
import { errorText } from '../api/client';
import { completeUpload, createUpload, uploadToS3 } from '../api/files.js';
import { createFolder } from '../api/items';
import { buttonPrimary, buttonSecondary, inputClass } from '../ui';
import { ItemRow } from './ItemRow';
import { useChildren } from './useChildren';

type Props = {
  folderId: string;
  onOpen: (folder: Item) => void;
  /** Called after an upload or a delete, so the usage bar can refresh. */
  onStorageChanged: () => void;
};

type UploadState =
  | {
      status: 'preparing';
    }
  | {
      status: 'uploading';
      progress: number;
    }
  | {
      status: 'finishing';
    };

/** One folder's contents plus the "new folder" form. Render it with key={folderId}. */
export function FolderView({ folderId, onOpen, onStorageChanged }: Props) {
  const { state, reload } = useChildren(folderId);

  // After any change to the list, also refresh the usage (a rename refreshes it needlessly,
  // but one small extra request keeps this simple).
  const changed = () => {
    reload();
    onStorageChanged();
  };
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploadState, setUploadState] = useState<UploadState | null>(null);

  async function handleCreate(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await createFolder(newName, folderId);
      setNewName('');
      reload();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(file: File) {
    setBusy(true);
    setError(null);
    setUploadState({ status: 'preparing' });
    try {
      const { item, upload } = await createUpload({
        name: file.name,
        parentId: folderId,
        size: file.size,
        contentType: file.type || 'application/octet-stream',
      });

      setUploadState({ status: 'uploading', progress: 0 });
      await uploadToS3(upload, file, (fraction) =>
        setUploadState({ status: 'uploading', progress: fraction }),
      );
      setUploadState({ status: 'finishing' });
      await completeUpload(item.id);
      changed();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      setUploadState(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <form onSubmit={(e) => void handleCreate(e)} className="flex flex-1 gap-2">
          <input
            aria-label="New folder name"
            placeholder="New folder name"
            className={`${inputClass} flex-1`}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={255}
          />
          <button type="submit" className={buttonPrimary} disabled={busy || !newName.trim()}>
            Create folder
          </button>
        </form>

        {/* Browsers only open the file picker from an <input type="file">. Clicking the label
            clicks the input inside it; sr-only hides the input but keeps it reachable by keyboard. */}
        <label
          className={`${buttonSecondary} flex cursor-pointer items-center focus-within:ring-2 focus-within:ring-blue-400 ${
            busy ? 'pointer-events-none opacity-50' : ''
          }`}
        >
          {busy ? 'Working…' : 'Upload file'}
          <input
            type="file"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ''; // so picking the same file again still fires onChange
              if (file) void handleUpload(file);
            }}
          />
        </label>
      </div>

      {uploadState && (
        <div className="space-y-1 text-sm text-slate-500">
          {uploadState.status === 'preparing' && <p>Preparing…</p>}
          {uploadState.status === 'uploading' && (
            <>
              <p>Uploading… {Math.round(uploadState.progress * 100)}%</p>
              <progress
                aria-label="Upload progress"
                className="w-full"
                value={uploadState.progress}
              />
            </>
          )}
          {uploadState.status === 'finishing' && <p>Finishing…</p>}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      {state.status === 'loading' && <p className="text-slate-500">Loading…</p>}

      {state.status === 'error' && (
        <p role="alert" className="text-red-600">
          Could not load this folder: {state.message}
        </p>
      )}

      {state.status === 'ok' &&
        (state.items.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-500">
            This folder is empty.
          </p>
        ) : (
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {state.items.map((item) => (
              <ItemRow key={item.id} item={item} onOpen={onOpen} onChanged={changed} />
            ))}
          </ul>
        ))}
    </div>
  );
}
