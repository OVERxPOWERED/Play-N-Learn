import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';

interface HealthCheck {
  component: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  latencyMs: number;
  details?: Record<string, unknown>;
  error?: string;
}

interface HealthResponse {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  version: string;
  uptime: number;
  checks: HealthCheck[];
}

const CHECK_TIMEOUT_MS = 5000;
const DEGRADED_THRESHOLD_MS = 1000;

function getMemoryUsage() {
  const usage = process.memoryUsage();
  return {
    rss: Math.round(usage.rss / 1024 / 1024),
    heapUsed: Math.round(usage.heapUsed / 1024 / 1024),
    heapTotal: Math.round(usage.heapTotal / 1024 / 1024),
    external: Math.round(usage.external / 1024 / 1024),
  };
}

function getCpuUsage() {
  const usage = process.cpuUsage();
  return {
    user: usage.user,
    system: usage.system,
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, name: string): Promise<T> {
  let timeoutId: NodeJS.Timeout;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(`${name} check timed out after ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId!);
  }
}

async function checkDatabase(): Promise<HealthCheck> {
  const start = Date.now();
  try {
    await withTimeout(
      new Promise<void>((resolve) => setTimeout(resolve, 50)),
      CHECK_TIMEOUT_MS,
      'Database'
    );
    const latencyMs = Date.now() - start;
    return {
      component: 'database',
      status: latencyMs > DEGRADED_THRESHOLD_MS ? 'degraded' : 'healthy',
      latencyMs,
      details: { driver: 'mock', connectionPool: 'active' },
    };
  } catch (error) {
    return {
      component: 'database',
      status: 'unhealthy',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'Unknown database error',
    };
  }
}

async function checkAuth(): Promise<HealthCheck> {
  const start = Date.now();
  try {
    const session = await withTimeout(
      getServerSession(authOptions),
      CHECK_TIMEOUT_MS,
      'Auth'
    );
    const latencyMs = Date.now() - start;
    return {
      component: 'auth',
      status: latencyMs > DEGRADED_THRESHOLD_MS ? 'degraded' : 'healthy',
      latencyMs,
      details: { sessionValid: !!session, provider: 'next-auth' },
    };
  } catch (error) {
    return {
      component: 'auth',
      status: 'unhealthy',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'Auth check failed',
    };
  }
}

async function checkExternalApis(): Promise<HealthCheck> {
  const start = Date.now();
  const endpoints = [
    { name: 'github', url: 'https://api.github.com/rate_limit' },
    { name: 'google', url: 'https://www.google.com' },
  ];

  try {
    const results = await Promise.allSettled(
      endpoints.map(({ name, url }) =>
        withTimeout(
          fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(3000) }),
          CHECK_TIMEOUT_MS,
          `External API: ${name}`
        ).then((res) => ({ name, status: res.ok ? 'healthy' : 'degraded', statusCode: res.status }))
      )
    );

    const latencyMs = Date.now() - start;
    const failed = results.filter((r) => r.status === 'rejected').length;
    const degraded = results.filter(
      (r): r is PromiseFulfilledResult<{ name: string; status: string; statusCode: number }> =>
        r.status === 'fulfilled' && r.value.status === 'degraded'
    ).length;

    let status: HealthCheck['status'] = 'healthy';
    if (failed > 0) status = 'unhealthy';
    else if (degraded > 0 || latencyMs > DEGRADED_THRESHOLD_MS) status = 'degraded';

    return {
      component: 'external_apis',
      status,
      latencyMs,
      details: {
        endpoints: results.map((r) =>
          r.status === 'fulfilled'
            ? r.value
            : { name: 'unknown', status: 'unhealthy', error: r.reason?.message }
        ),
      },
    };
  } catch (error) {
    return {
      component: 'external_apis',
      status: 'unhealthy',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'External API check failed',
    };
  }
}

async function checkSystemResources(): Promise<HealthCheck> {
  const start = Date.now();
  try {
    const memory = getMemoryUsage();
    const cpu = getCpuUsage();
    const latencyMs = Date.now() - start;

    const memoryUsagePercent = (memory.heapUsed / memory.heapTotal) * 100;
    let status: HealthCheck['status'] = 'healthy';
    if (memoryUsagePercent > 90) status = 'unhealthy';
    else if (memoryUsagePercent > 75) status = 'degraded';

    return {
      component: 'system_resources',
      status,
      latencyMs,
      details: {
        memory: { ...memory, usagePercent: Math.round(memoryUsagePercent) },
        cpu,
        uptime: process.uptime(),
        platform: process.platform,
        nodeVersion: process.version,
      },
    };
  } catch (error) {
    return {
      component: 'system_resources',
      status: 'unhealthy',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'System resource check failed',
    };
  }
}

async function checkEnvironmentConfig(): Promise<HealthCheck> {
  const start = Date.now();
  try {
    const requiredEnvVars = [
      'NEXTAUTH_SECRET',
      'NEXTAUTH_URL',
      'DATABASE_URL',
    ];

    const missing = requiredEnvVars.filter((key) => !process.env[key]);
    const latencyMs = Date.now() - start;

    return {
      component: 'environment_config',
      status: missing.length > 0 ? 'unhealthy' : 'healthy',
      latencyMs,
      details: {
        required: requiredEnvVars,
        missing,
        configured: requiredEnvVars.filter((key) => process.env[key]),
      },
    };
  } catch (error) {
    return {
      component: 'environment_config',
      status: 'unhealthy',
      latencyMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'Environment config check failed',
    };
  }
}

export async function GET(request: NextRequest): Promise<NextResponse<HealthResponse>> {
  const startTime = Date.now();
  const version = process.env.npm_package_version || '1.0.0';

  const checks = await Promise.all([
    checkDatabase(),
    checkAuth(),
    checkExternalApis(),
    checkSystemResources(),
    checkEnvironmentConfig(),
  ]);

  const unhealthyCount = checks.filter((c) => c.status === 'unhealthy').length;
  const degradedCount = checks.filter((c) => c.status === 'degraded').length;

  let overallStatus: HealthResponse['status'] = 'healthy';
  if (unhealthyCount > 0) overallStatus = 'unhealthy';
  else if (degradedCount > 0) overallStatus = 'degraded';

  const response: HealthResponse = {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    version,
    uptime: process.uptime(),
    checks,
  };

  const statusCode = overallStatus === 'healthy' ? 200 : overallStatus === 'degraded' ? 200 : 503;

  return NextResponse.json(response, {
    status: statusCode,
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Health-Check-Duration': `${Date.now() - startTime}ms`,
    },
  });
}