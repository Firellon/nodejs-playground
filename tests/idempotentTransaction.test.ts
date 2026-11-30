import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PostgreSqlContainer, StartedPostgreSqlContainer } from "@testcontainers/postgresql"

import { Pool, QueryResult } from "pg";
import { recordDeath } from "../src/idempotentTransaction";

type Player = {
    id: string
    death_count: number
}

type PlayerRequest = {
    idempotency_key: string
    player_id: string
    session_id: string
    death_cause: string
    response: object
}

describe('recordDeath', () => {
    let container: StartedPostgreSqlContainer
    let pool: Pool

    beforeAll(async () => {
        container = await new PostgreSqlContainer("postgres:13.3-alpine").start();
        const connectionUri = container.getConnectionUri();
        pool = new Pool({ connectionString: connectionUri });        
    }, 20_000);

    beforeEach(async () => {
        await pool.query(`CREATE TABLE players (
            id UUID PRIMARY KEY,
            death_count INTEGER NOT NULL DEFAULT 0
        );`);
        await pool.query(`CREATE TABLE player_requests (
            idempotency_key TEXT PRIMARY KEY,
            player_id UUID NOT NULL,
            session_id UUID NOT NULL,
            death_cause TEXT NOT NULL,
            response JSONB
        );`);
    })

    async function createPlayer(playerId: string, deathCount: number = 0): Promise<QueryResult<Player>>  {
        return pool.query<Player>(`INSERT INTO players (id, death_count) VALUES ($1, $2) RETURNING id, death_count;`,  [playerId, deathCount]);
    }

    it('replays the original response without incrementing the death count twice', async () => {
        const firstPlayerId = crypto.randomUUID()
        const firstPlayerCreation = await createPlayer(firstPlayerId);
        const firstSessionId = crypto.randomUUID()
        // test #1
        expect(firstPlayerCreation.rowCount).toEqual(1);
        expect(firstPlayerCreation.rows[0].death_count).toEqual(0);    

        const result1 = await recordDeath(pool, {
            playerId: firstPlayerId,
            sessionId: firstSessionId,
            deathCause: "fall",
            idempotencyKey: "A"
        });
        // test #2
        expect(result1.statusCode).toEqual(201);
        expect(result1.deathCount).toEqual(1);

        const result2 = await recordDeath(pool, {
            playerId: firstPlayerId,
            sessionId: firstSessionId,
            deathCause: "fire",
            idempotencyKey: "B"
        });
        // test #3
        expect(result2.statusCode).toEqual(201);
        expect(result2.deathCount).toEqual(2);

        const result3 = await recordDeath(pool, {
            playerId: firstPlayerId,
            sessionId: firstSessionId,
            deathCause: "fall",
            idempotencyKey: "A"
        });
        // test #3
        expect(result3).toEqual(result1);

        const playersList = await pool.query<Player>(`SELECT * FROM players;`);
        expect(playersList.rowCount).toEqual(1);
        expect(playersList.rows[0].death_count).toEqual(2);

        const playerRequestsList = await pool.query<PlayerRequest>(`SELECT * FROM player_requests;`);
        expect(playerRequestsList.rowCount).toEqual(2);
    }, 20_000);

    afterEach(async () => {
        await pool.query(`DROP TABLE players;`);
        await pool.query(`DROP TABLE player_requests;`);
    })

    afterAll(async () => {
        await pool.end();
        await container.stop();
    }, 20_000)
});