import type { UsageResponse } from '@cloudbox/shared';

/** 1536 → "1.5 KB". Binary units (1 KB = 1024 B), like the quota itself. */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/** "120.5 MB of 1.0 GB used", with a bar that turns red when the space is almost gone. */
export function UsageBar({ usage }: { usage: UsageResponse }) {
  const percent = Math.min(100, (usage.usedBytes / usage.quotaBytes) * 100);
  const almostFull = percent >= 90;

  return (
    <div className="space-y-1">
      {/* The text carries the information; the bar is only a visual aid. */}
      <p className="text-sm text-slate-600">
        {formatBytes(usage.usedBytes)} of {formatBytes(usage.quotaBytes)} used
      </p>
      <div aria-hidden="true" className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className={`h-full rounded-full ${almostFull ? 'bg-red-500' : 'bg-blue-600'}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
