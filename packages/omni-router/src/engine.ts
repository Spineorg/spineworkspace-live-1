/**
 * Execution Engine — Handles tool execution with retries, caching, concurrency control
 */

import type {
  ToolCall,
  ToolResult,
  ToolError,
  ConnectorExecutionContext,
  ConnectorExecutor,
  OmniRouterConfig,
  RouterStats,
  ConnectorRegistration,
  ConnectorCredentials,
  ActiveExecution,
} from "./types";
import { connectorRegistry } from "./registry";

const DEFAULT_CONFIG: OmniRouterConfig = {
  defaultTimeoutMs: 30000,
  maxRetries: 3,
  retryBackoffMs: 1000,
  enableCaching: true,
  cacheTtlMs: 60000,
  defaultMaxConcurrency: 10,
  enableTracing: true,
};

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

export class ExecutionEngine {
  private config: OmniRouterConfig;
  private executors = new Map<string, ConnectorExecutor>();
  private cache = new Map<string, CacheEntry<ToolResult>>();
  private activeExecutions = new Map<string, ActiveExecution>();
  private stats: RouterStats = {
    totalCalls: 0,
    successfulCalls: 0,
    failedCalls: 0,
    avgDurationMs: 0,
    byProvider: {} as Record<string, { calls: number; errors: number; avgMs: number }>,
    byTool: {} as Record<string, { calls: number; errors: number; avgMs: number }>,
    activeExecutions: 0,
  };
  private totalDurationMs = 0;

  constructor(config: Partial<OmniRouterConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /** Register a connector executor */
  registerExecutor(connectorId: string, executor: ConnectorExecutor): void {
    this.executors.set(connectorId, executor);
  }

  /** Unregister a connector executor */
  unregisterExecutor(connectorId: string): boolean {
    return this.executors.delete(connectorId);
  }

  /** Execute a tool call */
  async execute(call: ToolCall): Promise<ToolResult> {
    const startTime = Date.now();
    const requestId = call.requestId || `req_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const abortController = new AbortController();

    // Track active execution
    this.activeExecutions.set(requestId, {
      call,
      startTime,
      abortController,
    });
    this.updateStatsActive();

    try {
      // 1. Find connector for this tool
      const connector = connectorRegistry.findByTool(call.tool);
      if (!connector) {
        return this.createErrorResult(
          call,
          {
            code: "TOOL_NOT_FOUND",
            message: `No connector provides tool: ${call.tool}`,
            retryable: false,
          },
          startTime
        );
      }

      // 2. Check connector health
      if (!connector.healthy) {
        return this.createErrorResult(
          call,
          {
            code: "CONNECTOR_UNHEALTHY",
            message: `Connector ${connector.id} is unhealthy`,
            retryable: true,
          },
          startTime,
          0,
          connector
        );
      }

      // 3. Check rate limits
      const rateLimitError = this.checkRateLimit(connector, call.caller.userId);
      if (rateLimitError) {
        return this.createErrorResult(call, rateLimitError, startTime, 0, connector);
      }

      // 4. Check concurrency
      const concurrencyError = this.checkConcurrency(connector);
      if (concurrencyError) {
        return this.createErrorResult(call, concurrencyError, startTime, 0, connector);
      }

      // 5. Get user credentials
      let credentials = connectorRegistry.getCredentials(call.caller.userId, connector.id);
      if (!credentials && (!connector.authConfig || connector.authConfig.type === "none")) {
        credentials = { type: "none" };
      }
      if (!credentials) {
        return this.createErrorResult(
          call,
          {
            code: "CREDENTIALS_MISSING",
            message: `No credentials for connector ${connector.id} (user: ${call.caller.userId})`,
            retryable: false,
          },
          startTime,
          0,
          connector
        );
      }

      // 6. Check cache
      const cacheKey = this.getCacheKey(call);
      if (this.config.enableCaching) {
        const cached = this.cache.get(cacheKey);
        if (cached && cached.expiresAt > Date.now()) {
          return this.createCachedResult(call, cached.data, connector, startTime);
        }
      }

      // 7. Get executor
      const executor = this.executors.get(connector.id);
      if (!executor) {
        return this.createErrorResult(
          call,
          {
            code: "EXECUTOR_NOT_FOUND",
            message: `No executor registered for connector: ${connector.id}`,
            retryable: false,
          },
          startTime,
          0,
          connector
        );
      }

      // 8. Validate credentials
      const valid = await executor.validateCredentials(credentials);
      if (!valid) {
        // Try to refresh
        if (executor.refreshCredentials) {
          const refreshed = await executor.refreshCredentials(credentials);
          connectorRegistry.setCredentials(call.caller.userId, connector.id, refreshed);
          credentials = refreshed;
        } else {
          return this.createErrorResult(
            call,
            {
              code: "CREDENTIALS_INVALID",
              message: `Invalid credentials for connector ${connector.id}`,
              retryable: false,
            },
            startTime,
            0,
            connector
          );
        }
      }

      // 9. Execute with retries
      const result = await this.executeWithRetries(
        call,
        connector,
        credentials,
        executor,
        startTime
      );

      // 10. Cache successful result
      if (this.config.enableCaching && result.success) {
        this.cache.set(cacheKey, {
          data: result,
          expiresAt: Date.now() + this.config.cacheTtlMs,
        });
      }

      // 11. Update stats
      this.recordStats(connector.provider, call.tool, result, Date.now() - startTime);

      return result;
    } finally {
      this.activeExecutions.delete(requestId);
      this.updateStatsActive();
    }
  }

  /** Execute with retry logic */
  private async executeWithRetries(
    call: ToolCall,
    connector: ConnectorRegistration,
    credentials: ConnectorCredentials,
    executor: ConnectorExecutor,
    startTime: number
  ): Promise<ToolResult> {
    let lastError: ToolError | undefined;
    let retryCount = 0;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      retryCount = attempt;

      try {
        const ctx: ConnectorExecutionContext = {
          call,
          credentials,
          connector,
          sharedContext: {},
        };

        // Apply timeout
        const timeoutPromise = new Promise<ToolResult>((_, reject) => {
          setTimeout(() => reject(new Error("Execution timeout")), this.config.defaultTimeoutMs);
        });

        const executionPromise = executor.execute(ctx);
        const result = await Promise.race([executionPromise, timeoutPromise]);

        if (result.success) {
          return result;
        }

        lastError = result.error;
        if (lastError && !lastError.retryable) {
          break; // Don't retry non-retryable errors
        }

        // Wait before retry with exponential backoff
        if (attempt < this.config.maxRetries) {
          await this.sleep(this.config.retryBackoffMs * Math.pow(2, attempt));
        }
      } catch (error) {
        lastError = {
          code: "EXECUTION_ERROR",
          message: error instanceof Error ? error.message : "Unknown execution error",
          retryable: true,
        };

        if (attempt < this.config.maxRetries) {
          await this.sleep(this.config.retryBackoffMs * Math.pow(2, attempt));
        }
      }
    }

    return this.createErrorResult(call, lastError!, startTime, retryCount);
  }

  private rateLimitWindows = new Map<string, number[]>();

  private checkRateLimit(connector: ConnectorRegistration, userId: string): ToolError | null {
    if (!connector.rateLimit) return null;

    const { requests, windowMs } = connector.rateLimit;
    const now = Date.now();
    const key = `${connector.id}:${userId}`;
    const windowStart = now - windowMs;

    const timestamps = (this.rateLimitWindows.get(key) || []).filter((ts) => ts > windowStart);
    if (timestamps.length >= requests) {
      return {
        code: "RATE_LIMIT_EXCEEDED",
        message: `Rate limit of ${requests} requests per ${windowMs / 1000}s exceeded for connector ${connector.id}`,
        retryable: true,
      };
    }

    timestamps.push(now);
    this.rateLimitWindows.set(key, timestamps);
    return null;
  }

  private checkConcurrency(connector: ConnectorRegistration): ToolError | null {
    const maxConcurrency = connector.maxConcurrency || this.config.defaultMaxConcurrency;
    const activeCount = Array.from(this.activeExecutions.values()).filter(
      (e) =>
        connector.tools.includes(e.call.tool) || e.call.tool.startsWith(connector.provider + ".")
    ).length;

    if (activeCount >= maxConcurrency) {
      return {
        code: "CONCURRENCY_LIMIT",
        message: `Concurrency limit reached for ${connector.provider}`,
        retryable: true,
      };
    }
    return null;
  }

  private getCacheKey(call: ToolCall): string {
    const tenantPrefix = call.caller.tenantId ? `${call.caller.tenantId}:` : "";
    return `${tenantPrefix}${call.caller.userId}:${call.tool}:${JSON.stringify(call.args)}`;
  }

  private createErrorResult(
    _call: ToolCall,
    error: ToolError,
    startTime: number,
    retryCount = 0,
    connector?: ConnectorRegistration
  ): ToolResult {
    return {
      success: false,
      error,
      meta: {
        connectorId: connector?.id || "",
        provider: connector?.provider || "",
        durationMs: Date.now() - startTime,
        executedAt: new Date().toISOString(),
        retryCount,
        cached: false,
      },
    };
  }

  private createCachedResult(
    _call: ToolCall,
    cachedResult: ToolResult,
    connector: ConnectorRegistration,
    startTime: number
  ): ToolResult {
    return {
      ...cachedResult,
      meta: {
        ...cachedResult.meta,
        connectorId: connector.id,
        provider: connector.provider,
        durationMs: Date.now() - startTime,
        executedAt: new Date().toISOString(),
        retryCount: 0,
        cached: true,
      },
    };
  }

  private recordStats(
    provider: string,
    tool: string,
    result: ToolResult,
    durationMs: number
  ): void {
    this.stats.totalCalls++;
    this.totalDurationMs += durationMs;
    this.stats.avgDurationMs = this.totalDurationMs / this.stats.totalCalls;

    if (result.success) {
      this.stats.successfulCalls++;
    } else {
      this.stats.failedCalls++;
    }

    // By provider
    if (!this.stats.byProvider[provider]) {
      this.stats.byProvider[provider] = { calls: 0, errors: 0, avgMs: 0 };
    }
    this.stats.byProvider[provider].calls++;
    if (!result.success) this.stats.byProvider[provider].errors++;

    // By tool
    if (!this.stats.byTool[tool]) {
      this.stats.byTool[tool] = { calls: 0, errors: 0, avgMs: 0 };
    }
    this.stats.byTool[tool].calls++;
    if (!result.success) this.stats.byTool[tool].errors++;
  }

  private updateStatsActive(): void {
    this.stats.activeExecutions = this.activeExecutions.size;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Get router statistics */
  getStats(): RouterStats {
    return { ...this.stats };
  }

  /** Clear cache */
  clearCache(): void {
    this.cache.clear();
  }

  /** Get active executions */
  getActiveExecutions(): ActiveExecution[] {
    return Array.from(this.activeExecutions.values());
  }

  /** Cancel an active execution */
  cancelExecution(requestId: string): boolean {
    const execution = this.activeExecutions.get(requestId);
    if (execution) {
      execution.abortController.abort();
      this.activeExecutions.delete(requestId);
      this.updateStatsActive();
      return true;
    }
    return false;
  }
}

/** Default execution engine instance */
export const executionEngine = new ExecutionEngine();
