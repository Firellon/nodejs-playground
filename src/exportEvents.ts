import { Readable, Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export async function exportEvents(
    events: AsyncIterable<unknown>,
    destination: Writable
): Promise<void> {
    const eventReadable = Readable.from(events, { objectMode: true });
    const toNdJson = new Transform({
        writableObjectMode: true,
        readableObjectMode: false,
        transform(data, enc, cb) {
            let jsonString: string | undefined;
            try {
                jsonString = JSON.stringify(data);
            } catch (err) {
                cb(err as Error);
                return;
            }
            if (jsonString === undefined) {
                cb(new Error("Passed unserializable JSON"));
                return;
            }

            cb(null, jsonString + '\n');
        },
    });

    await pipeline(
        eventReadable,
        toNdJson,
        destination
    );
    console.log('Export succeeded');
}
