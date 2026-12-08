import { describe, expect, it, vi } from 'vitest';
import type { SavedSpot } from '@skate/shared';
import { importLocalSpots, type SavedStore } from './store';

const spot = (id: string): SavedSpot => ({
  id,
  osmId: `node/${id}`,
  name: `Spot ${id}`,
  kind: 'park',
  lat: 1,
  lon: 2,
  tags: {},
  note: 'n',
  createdAt: '2026-06-01T12:00:00.000Z',
});

function fakeStore(spots: SavedSpot[] = []) {
  return {
    list: vi.fn(async () => spots),
    add: vi.fn<SavedStore['add']>(async (input) => ({ ...spot('new'), ...input })),
    update: vi.fn<SavedStore['update']>(),
    remove: vi.fn<SavedStore['remove']>(async () => undefined),
  } satisfies SavedStore;
}

describe('importLocalSpots', () => {
  it("moves every device spot into the account, without the device's id", async () => {
    const device = fakeStore([spot('1'), spot('2')]);
    const account = fakeStore();

    expect(await importLocalSpots(device, account)).toEqual({ moved: 2, failed: 0 });
    expect(account.add).toHaveBeenCalledWith({
      osmId: 'node/1',
      name: 'Spot 1',
      kind: 'park',
      lat: 1,
      lon: 2,
      tags: {},
      note: 'n',
    });
    expect(device.remove.mock.calls).toEqual([['1'], ['2']]);
  });

  it('keeps a spot on the device when the account fails to take it', async () => {
    const device = fakeStore([spot('1'), spot('2')]);
    const account = fakeStore();
    account.add.mockRejectedValueOnce(new Error('offline'));

    expect(await importLocalSpots(device, account)).toEqual({ moved: 1, failed: 1 });
    expect(device.remove.mock.calls).toEqual([['2']]);
  });
});
