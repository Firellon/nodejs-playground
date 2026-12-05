import { describe, expect, it } from 'vitest';
import { exportEvents } from '../src/exportEvents';
import { Writable } from 'node:stream';
import { assert } from 'node:console';


class TestWritable extends Writable {
    private chunkCount = 0;
    private failCount = 0;
    private throwable: Error

    constructor(failCount: number, throwable: Error) {
        super();
        if (failCount > 0) this.failCount = failCount;
        this.throwable = throwable;
    }

    _write(chunk: any, encoding: BufferEncoding, callback: (error?: Error | null) => void) {
        this.chunkCount++;
        if (this.failCount > 0 && this.chunkCount >= this.failCount) {
            callback(this.throwable);
            return;
        }
        console.log('Received:', chunk.toString());
        callback();
    }

    get writeCount(): number {
        return this.chunkCount;
    }
}

class TestAsyncIterable {
    private cleanupExecuted = false;
    private itemsToProduce = 0;
    private itemsProduced = 0;

    constructor(itemsToProduce: number) {
        this.cleanupExecuted = false;
        this.itemsToProduce = itemsToProduce;
        this.itemsProduced = 0;
    }

    get producedCount(): number {
        return this.itemsProduced;
    }

    get isCleanupExecuted(): boolean {
        return this.cleanupExecuted;
    }

    async *[Symbol.asyncIterator]() {
        try {
            for (var i = 1; i <= this.itemsToProduce; i++) {
                this.itemsProduced++;
                yield i;
            }
        } finally {
            this.cleanupExecuted = true;
        }
        
    }
}

describe('exportEventsPipeline', () => {
    it("successfully fails at the 3rd element passed to Writable", async () => {
        const errorCount = 3;
        const totalCount = 100_000;
        const asyncIterable = new TestAsyncIterable(totalCount);
        var testError = new Error(`Failed to process chunk ${errorCount} as expected`);
        var testWritable = new TestWritable(errorCount, testError);

        await expect(
            exportEvents(asyncIterable, testWritable)
        ).rejects.toBe(testError);
        expect(testWritable.writeCount).toEqual(errorCount);
        expect(testWritable.destroyed).toBe(true);

        expect(asyncIterable.isCleanupExecuted).toBe(true);
        expect(asyncIterable.producedCount).toBeGreaterThanOrEqual(errorCount);
        expect(asyncIterable.producedCount).toBeLessThan(totalCount);
    })
});
