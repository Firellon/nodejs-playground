import { Pool, PoolClient } from "pg";

// CREATE TABLE events (
//     event_id BIGSERIAL PRIMARY KEY,
//     session_id UUID NOT NULL,
//     created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
//     payload JSONB NOT NULL
// );

// CREATE INDEX events_session_event_idx
//     ON events (session_id, event_id);

// Requirements
// - Guarantee consistent snapshot visibility throughout the export.
// - Use keyset pagination.
// - Do not use OFFSET.
// - Do not load all events into memory.
// - Correctly manage the database connection and transaction lifecycle.
// - Handle database errors.
// - Ensure resources are released even if the caller stops consuming the generator prematurely.
// You may assume that batchSize is a valid positive integer.

type PlaytestEvent = {
    event_id: string;
    session_id: string;
    created_at: Date;
    payload: unknown;
};

export async function* exportEvents(
    pool: Pool,
    sessionId: string,
    batchSize: number = 1000
): AsyncGenerator<PlaytestEvent> {
    let client = await pool.connect();
    let destroyConnection = false;
    try {
        await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;');
        let cursor: Date | undefined;
        let nextBatchExists = true;

        while (nextBatchExists) {
            const events = await tryFetchNextBatch(client, sessionId, batchSize, cursor);
            const eventCount = events.length;
            if (eventCount == 0) break;

            nextBatchExists = eventCount >= batchSize;
            cursor = events[eventCount - 1].created_at;
            for (const batchEvent of events) {
                yield batchEvent;
            }
        }

        await client.query('COMMIT');
    } catch (queryError) {
        try {
            console.error('Query failed:', queryError);
            await client.query('ROLLBACK');
        } catch (rollbackError) {
            destroyConnection = true;
            console.error('Rollback failed:', rollbackError);
        }
        throw queryError;
    } finally {
        client.release(destroyConnection);
    }
}

async function tryFetchNextBatch(client: PoolClient, sessionId: string, batchSize: number, cursor?: Date): Promise<PlaytestEvent[]> {
    if (!cursor) {
        const results = await client.query<PlaytestEvent>(
            `SELECT *
            FROM events
            WHERE session_id = $1
            ORDER BY event_id ASC
            LIMIT $2;`,
            [sessionId, batchSize]
        );
        return results.rows;
    }

    return (await client.query<PlaytestEvent>(
        `SELECT *
        FROM events
        WHERE session_id = $1 AND created_at > $2
        ORDER BY event_id ASC
        LIMIT $3;`,
        [sessionId, cursor, batchSize]
    )).rows;
}