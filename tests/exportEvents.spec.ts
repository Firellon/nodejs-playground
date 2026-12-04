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

describe('exportEventsPipeline', () => {
    it("successfully fails at the 3rd element passed to Writable", async () => {
        let cleanupExecuted = false;
        const asyncIterable = {
            async *[Symbol.asyncIterator]() {
                try {
                    for (var i = 1; i < 6; i++) {
                        yield i;
                    }
                } finally {
                    cleanupExecuted = true;
                }
                
            }
        };
        var testError = new Error(`Failed to process chunk 3 as expected`);
        var testWritable = new TestWritable(3, testError);

        await expect(
            exportEvents(asyncIterable, testWritable)
        ).rejects.toBe(testError);
        expect(testWritable.writeCount).toEqual(3);
        expect(testWritable.destroyed).toBe(true);
        
        expect(cleanupExecuted).toBe(true);
    })
});
