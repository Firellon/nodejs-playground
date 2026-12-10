import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PostgreSqlContainer, StartedPostgreSqlContainer } from "@testcontainers/postgresql"

import { Pool, QueryResult } from "pg";
import { DeathRequest, recordDeath } from "../src/idempotentTransaction";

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
    }, 20_000);

    beforeEach(async () => {
        await pool.query(`
            TRUNCATE TABLE player_requests, players;
        `);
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
            idempotencyKey: "1A"
        });
        // test #2
        expect(result1.statusCode).toEqual(201);
        expect(result1.deathCount).toEqual(1);

        const result2 = await recordDeath(pool, {
            playerId: firstPlayerId,
            sessionId: firstSessionId,
            deathCause: "fire",
            idempotencyKey: "1B"
        });
        // test #3
        expect(result2.statusCode).toEqual(201);
        expect(result2.deathCount).toEqual(2);

        const result3 = await recordDeath(pool, {
            playerId: firstPlayerId,
            sessionId: firstSessionId,
            deathCause: "fall",
            idempotencyKey: "1A"
        });
        // test #3
        expect(result3).toEqual(result1);

        const playersList = await pool.query<Player>(`SELECT * FROM players;`);
        expect(playersList.rowCount).toEqual(1);
        expect(playersList.rows[0].death_count).toEqual(2);

        const playerRequestsList = await pool.query<PlayerRequest>(`SELECT * FROM player_requests;`);
        expect(playerRequestsList.rowCount).toEqual(2);
    }, 20_000);

    it('records a death exactly once under concurrent retries', async () => {
        const firstPlayerId = crypto.randomUUID()
        const firstPlayerCreation = await createPlayer(firstPlayerId);
        const firstSessionId = crypto.randomUUID()
        // test #1
        expect(firstPlayerCreation.rowCount).toEqual(1);
        expect(firstPlayerCreation.rows[0].death_count).toEqual(0);

        const request: DeathRequest = {
            playerId: firstPlayerId,
            sessionId: firstSessionId,
            deathCause: "fall",
            idempotencyKey: "2A"
        };

        const outputs = await Promise.all(
            Array.from({ length: 10 }, () => recordDeath(pool, request))
        );

        for (const output of outputs) {
            expect(output).toEqual({
                statusCode: 201,
                deathCount: 1
            });
        }

        const playersList = await pool.query<Player>(`SELECT * FROM players;`);
        expect(playersList.rowCount).toEqual(1);
        expect(playersList.rows[0].id).toBe(firstPlayerId);
        expect(playersList.rows[0].death_count).toBe(1);

        const playerRequestsList = await pool.query<PlayerRequest>(`SELECT * FROM player_requests;`);
        expect(playerRequestsList.rowCount).toEqual(1);
        expect(playerRequestsList.rows[0].idempotency_key).toBe("2A");
        expect(playerRequestsList.rows[0].response).toEqual(outputs[0]);
    })

    afterAll(async () => {
        try {
            await pool?.end();
        } finally {
            await container?.stop();
        }
    }, 20_000);
});