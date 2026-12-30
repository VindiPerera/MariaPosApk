import type { SqlDriver, SqlValue } from './types';

/**
 * Wraps the single database connection and runs writes one at a time.
 *
 * expo-sqlite's withTransactionAsync lets other queries slip into an open transaction, and its
 * exclusive variant opens a second connection without our encryption key or foreign keys.
 * Queueing writes here avoids both problems.
 *
 * Inside write(), use only the `tx` argument. Calling run() or write() on the Database there
 * would wait for itself forever.
 */
export class Database {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly driver: SqlDriver) {}

  get<T>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    return this.driver.get<T>(sql, params);
  }

  all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.driver.all<T>(sql, params);
  }

  run(sql: string, params: SqlValue[] = []) {
    return this.enqueue(() => this.driver.run(sql, params));
  }

  /** Runs `task` in a transaction: everything is saved, or nothing is. */
  write<T>(task: (tx: SqlDriver) => Promise<T>): Promise<T> {
    return this.enqueue(async () => {
      await this.driver.exec('BEGIN IMMEDIATE');
      try {
        const result = await task(this.driver);
        await this.driver.exec('COMMIT');
        return result;
      } catch (error) {
        // A rollback failure must not hide the original error
        await this.driver.exec('ROLLBACK').catch(() => undefined);
        throw error;
      }
    });
  }

  /** Runs `task` between writes but outside a transaction, which attaching another database file needs. */
  alone<T>(task: (driver: SqlDriver) => Promise<T>): Promise<T> {
    return this.enqueue(() => task(this.driver));
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job);
    this.queue = result.catch(() => undefined);
    return result;
  }
}
