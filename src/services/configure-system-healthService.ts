/**
 * Service Module: System Health Checks and Diagnostics
 * Milestone: Milestone 3: Endpoints & Application Integration
 * Provides comprehensive health checking for production readiness.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy';

export interface HealthCheckDetail {
  status: HealthStatus;
  latencyMs: number;
  error?: string;
  message?: string;
}

export interface HealthCheckResult {
  status: HealthStatus;
  checks: Record<string, HealthCheckDetail>;
  timestamp: string;
}

export interface SystemMetrics {
  memory: {
    used: number;
    total: number;
    percentage: number;
  };
  uptime: number;
  cpu: {
    user: number;
    system: number;
  };
  platform: string;
  nodeVersion: string;
}

export interface AggregatedHealthStatus {
  status: HealthStatus;
  checks: Record<string, HealthCheckDetail>;
  metrics: SystemMetrics;
  timestamp: string;
}

interface CheckDatabaseOptions {
  prisma?: unknown;
}

interface CheckExternalApisOptions {
  endpoints?: Array<{ name: string; url: string; timeoutMs?: number }>;
}

interface CheckNextAuthOptions {
  request?: NextRequest;
}

const MEMORY_THRESHOLD_PERCENT = 85;
const CPU_THRESHOLD_PERCENT = 80;
const DATABASE_LATENCY_THRESHOLD_MS = 100;
const EXTERNAL_API_LATENCY_THRESHOLD_MS = 2000;

let prismaClient: unknown | null = null;

function getPrismaClient(): unknown | null {
  if (prismaClient) return prismaClient;
  try {
    const { PrismaClient } = require('@prisma/client');
    prismaClient = new PrismaClient();
    return prismaClient;
  } catch {
    return null;
  }
}

export class SystemHealthService {
  private readonly authSecret: string;
  private readonly externalApiEndpoints: Array<{ name: string; url: string; timeoutMs: number }>;

  constructor() {
    this.authSecret = process.env.NEXTAUTH_SECRET ?? '';
    this.externalApiEndpoints = [
      { name: 'googleOAuth', url: 'https://www.googleapis.com/oauth2/v3/certs', timeoutMs: 5000 },
      { name: 'github', url: 'https://api.github.com', timeoutMs: 5000 },
    ];
  }

  async checkDatabase(options: CheckDatabaseOptions = {}): Promise<HealthCheckDetail> {
    const start = Date.now();
    const client = options.prisma ?? getPrismaClient();

    if (!client) {
      return {
        status: 'unhealthy',
        latencyMs: Date.now() - start,
        error: 'Prisma client not available. @prisma/client not installed or initialization failed.',
        message: 'Database check skipped - Prisma not configured',
      };
    }

    try {
      await (client as { $queryRaw: (query: TemplateStringsArray) => Promise<unknown> }).$queryRaw`SELECT 1`;
      const latencyMs = Date.now() - start;
      return {
        status: latencyMs < DATABASE_LATENCY_THRESHOLD_MS ? 'healthy' : 'degraded',
        latencyMs,
        message: latencyMs < DATABASE_LATENCY_THRESHOLD_MS 
          ? 'Database connection successful' 
          : `Database connection slow (${latencyMs}ms)`,
      };
    } catch (error) {
      const latencyMs = Date.now() - start;
      return {
        status: 'unhealthy',
        latencyMs,
        error: error instanceof Error ? error.message : 'Unknown database error',
        message: 'Database connection failed',
      };
    }
  }

  async checkAuth(): Promise<HealthCheckDetail> {
    const start = Date.now();

    if (!this.authSecret) {
      return {
        status: 'unhealthy',
        latencyMs: Date.now() - start,
        error: 'NEXTAUTH_SECRET is not configured',
        message: 'Authentication secret missing',
      };
    }

    if (this.authSecret.length < 32) {
      return {
        status: 'degraded',
        latencyMs: Date.now() - start,
        message: 'NEXTAUTH_SECRET is shorter than recommended 32 characters',
      };
    }

    return {
      status: 'healthy',
      latencyMs: Date.now() - start,
      message: 'Authentication secret is properly configured',
    };
  }

  async checkNextAuthSession(options: CheckNextAuthOptions = {}): Promise<HealthCheckDetail> {
    const start = Date.now();

    try {
      const session = await getServerSession(authOptions);
      const latencyMs = Date.now() - start;

      if (!session) {
        return {
          status: 'healthy',
          latencyMs,
          message: 'NextAuth session check passed (no active session)',
        };
      }

      if (!session.user?.email) {
        return {
          status: 'degraded',
          latencyMs,
          message: 'Session exists but user email is missing',
        };
      }

      return {
        status: 'healthy',
        latencyMs,
        message: `NextAuth session valid for user: ${session.user.email}`,
      };
    } catch (error) {
      const latencyMs = Date.now() - start;
      return {
        status: 'unhealthy',
        latencyMs,
        error: error instanceof Error ? error.message : 'NextAuth session check failed',
        message: 'NextAuth session validation error',
      };
    }
  }

  async checkExternalApis(options: CheckExternalApisOptions = {}): Promise<HealthCheckDetail> {
    const start = Date.now();
    const endpoints = options.endpoints ?? this.externalApiEndpoints;
    const results: Record<string, HealthCheckDetail> = {};
    let overallStatus: HealthStatus = 'healthy';

    await Promise.all(
      endpoints.map(async (endpoint) => {
        const endpointStart = Date.now();
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), endpoint.timeoutMs);
          const response = await fetch(endpoint.url, { 
            signal: controller.signal, 
            method: 'HEAD',
            headers: { 'User-Agent': 'HealthCheck/1.0' },
          });
          clearTimeout(timeoutId);
          const latencyMs = Date.now() - endpointStart;
          
          const status: HealthStatus = response.ok 
            ? (latencyMs < EXTERNAL_API_LATENCY_THRESHOLD_MS ? 'healthy' : 'degraded')
            : 'degraded';
          
          if (status === 'degraded' && overallStatus === 'healthy') overallStatus = 'degraded';
          if (status === 'unhealthy') overallStatus = 'unhealthy';

          results[endpoint.name] = {
            status,
            latencyMs,
            message: response.ok 
              ? `API reachable (${latencyMs}ms)` 
              : `API returned ${response.status} (${latencyMs}ms)`,
          };
        } catch (error) {
          const latencyMs = Date.now() - endpointStart;
          overallStatus = 'unhealthy';
          results[endpoint.name] = {
            status: 'unhealthy',
            latencyMs,
            error: error instanceof Error ? error.message : 'Unknown error',
            message: `API unreachable: ${endpoint.url}`,
          };
        }
      })
    );

    const totalLatencyMs = Date.now() - start;
    return {
      status: overallStatus,
      latencyMs: totalLatencyMs,
      message: `External API checks completed: ${Object.keys(results).length} endpoints`,
      error: overallStatus === 'unhealthy' ? 'One or more external APIs unreachable' : undefined,
    };
  }

  async checkMemoryAndCpu(): Promise<HealthCheckDetail> {
    const start = Date.now();
    
    const memoryUsage = process.memoryUsage();
    const totalMemory = memoryUsage.heapTotal + memoryUsage.external;
    const usedMemory = memoryUsage.heapUsed;
    const memoryPercentage = (usedMemory / totalMemory) * 100;

    const cpuUsage = process.cpuUsage();
    const cpuTotal = cpuUsage.user + cpuUsage.system;
    const cpuPercentage = (cpuTotal / (process.uptime() * 1_000_000)) * 100;

    let status: HealthStatus = 'healthy';
    const messages: string[] = [];

    if (memoryPercentage > MEMORY_THRESHOLD_PERCENT) {
      status = 'unhealthy';
      messages.push(`Memory usage critical: ${memoryPercentage.toFixed(1)}%`);
    } else if (memoryPercentage > MEMORY_THRESHOLD_PERCENT * 0.8) {
      status = status === 'healthy' ? 'degraded' : status;
      messages.push(`Memory usage high: ${memoryPercentage.toFixed(1)}%`);
    }

    if (cpuPercentage > CPU_THRESHOLD_PERCENT) {
      status = 'unhealthy';
      messages.push(`CPU usage critical: ${cpuPercentage.toFixed(1)}%`);
    } else if (cpuPercentage > CPU_THRESHOLD_PERCENT * 0.8) {
      status = status === 'healthy' ? 'degraded' : status;
      messages.push(`CPU usage high: ${cpuPercentage.toFixed(1)}%`);
    }

    const latencyMs = Date.now() - start;
    return {
      status,
      latencyMs,
      message: messages.length > 0 ? messages.join('; ') : `System resources healthy (Memory: ${memoryPercentage.toFixed(1)}%, CPU: ${cpuPercentage.toFixed(1)}%)`,
      error: status === 'unhealthy' ? 'Resource thresholds exceeded' : undefined,
    };
  }

  async runHealthChecks(request?: NextRequest): Promise<HealthCheckResult> {
    const start = Date.now();
    
    const [
      databaseCheck,
      authCheck,
      nextAuthCheck,
      externalApisCheck,
      resourcesCheck,
    ] = await Promise.all([
      this.checkDatabase(),
      this.checkAuth(),
      this.checkNextAuthSession({ request }),
      this.checkExternalApis(),
      this.checkMemoryAndCpu(),
    ]);

    const checks = {
      database: databaseCheck,
      auth: authCheck,
      nextAuthSession: nextAuthCheck,
      externalApis: externalApisCheck,
      resources: resourcesCheck,
    };

    const statuses = Object.values(checks).map(c => c.status);
    let overallStatus: HealthStatus = 'healthy';
    
    if (statuses.includes('unhealthy')) {
      overallStatus = 'unhealthy';
    } else if (statuses.includes('degraded')) {
      overallStatus = 'degraded';
    }

    return {
      status: overallStatus,
      checks,
      timestamp: new Date().toISOString(),
    };
  }

  async getReadiness(request?: NextRequest): Promise<boolean> {
    const result = await this.runHealthChecks(request);
    return result.status !== 'unhealthy';
  }

  async getLiveness(): Promise<boolean> {
    const resourcesCheck = await this.checkMemoryAndCpu();
    return resourcesCheck.status !== 'unhealthy';
  }

  getSystemMetrics(): SystemMetrics {
    const memoryUsage = process.memoryUsage();
    const cpuUsage = process.cpuUsage();
    
    return {
      memory: {
        used: memoryUsage.heapUsed,
        total: memoryUsage.heapTotal,
        percentage: (memoryUsage.heapUsed / memoryUsage.heapTotal) * 100,
      },
      uptime: process.uptime(),
      cpu: {
        user: cpuUsage.user / 1000,
        system: cpuUsage.system / 1000,
      },
      platform: process.platform,
      nodeVersion: process.version,
    };
  }

  async getAggregatedHealth(request?: NextRequest): Promise<AggregatedHealthStatus> {
    const healthResult = await this.runHealthChecks(request);
    const metrics = this.getSystemMetrics();
    
    return {
      status: healthResult.status,
      checks: healthResult.checks,
      metrics,
      timestamp: healthResult.timestamp,
    };
  }
}

export const systemHealthService = new SystemHealthService();

export async function GET(request: NextRequest): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type') ?? 'full';
  
  try {
    let result: HealthCheckResult | AggregatedHealthStatus | { ready: boolean } | { alive: boolean };
    let statusCode = 200;

    switch (type) {
      case 'readiness': {
        const ready = await systemHealthService.getReadiness(request);
        result = { ready };
        statusCode = ready ? 200 : 503;
        break;
      }
      case 'liveness': {
        const alive = await systemHealthService.getLiveness();
        result = { alive };
        statusCode = alive ? 200 : 503;
        break;
      }
      case 'metrics': {
        result = systemHealthService.getSystemMetrics() as unknown as AggregatedHealthStatus;
        break;
      }
      case 'full':
      default: {
        result = await systemHealthService.getAggregatedHealth(request);
        statusCode = result.status === 'unhealthy' ? 503 : 200;
        break;
      }
    }

    return NextResponse.json(result, { 
      status: statusCode,
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Content-Type': 'application/json',
      },
    });
  } catch (error) {
    return NextResponse.json(
      { 
        status: 'unhealthy',
        error: error instanceof Error ? error.message : 'Health check failed',
        timestamp: new Date().toISOString(),
      },
      { status: 500 }
    );
  }
}