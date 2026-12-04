import { describe, it, expect, beforeEach, afterEach, vi, beforeAll, afterAll } from 'vitest';
import { createServer } from 'http';
import { parse } from 'url';
import next from 'next';
import request from 'supertest';
import { getServerSession } from 'next-auth';
import { PrismaClient } from '@prisma/client';
import { authOptions } from '@/lib/auth';

// Mock NextAuth
vi.mock('next-auth', () => ({
  getServerSession: vi.fn(),
}));

// Mock Prisma Client
const mockPrisma = {
  gameSession: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    count: vi.fn(),
  },
  user: {
    findUnique: vi.fn(),
  },
  $transaction: vi.fn((callback) => callback(mockPrisma)),
  $disconnect: vi.fn(),
};

vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn(() => mockPrisma),
}));

// Test utilities
const createMockSession = (userId = 'user-123', email = 'test@example.com', role = 'USER') => ({
  user: { id: userId, email, role },
  expires: new Date(Date.now() + 86400000).toISOString(),
});

const createMockGameSession = (overrides = {}) => ({
  id: 'session-123',
  userId: 'user-123',
  gameType: 'TIC_TAC_TOE',
  state: 'WAITING',
  boardState: null,
  currentPlayer: 'X',
  winner: null,
  metadata: {},
  createdAt: new Date('2024-01-01T00:00:00Z'),
  updatedAt: new Date('2024-01-01T00:00:00Z'),
  ...overrides,
});

const createMockPaginatedResponse = (sessions: any[], total: number, page: number, limit: number) => ({
  data: sessions,
  pagination: {
    page,
    limit,
    total,
    totalPages: Math.ceil(total / limit),
    hasNext: page * limit < total,
    hasPrev: page > 1,
  },
});

// Test app setup
let app: ReturnType<typeof next>;
let server: ReturnType<typeof createServer>;
let baseUrl: string;

beforeAll(async () => {
  app = next({ dev: false, dir: process.cwd() });
  await app.prepare();
  server = createServer(app.getRequestHandler());
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const address = server.address();
  baseUrl = `http://localhost:${(address as any).port}`;
});

afterAll(async () => {
  await server.close();
  await app.close();
  await mockPrisma.$disconnect();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getServerSession).mockResolvedValue(null);
});

describe('Game Sessions API Integration Tests', () => {
  describe('GET /api/game-sessions', () => {
    it('should return 401 when unauthenticated', async () => {
      vi.mocked(getServerSession).mockResolvedValue(null);

      const response = await request(baseUrl)
        .get('/api/game-sessions')
        .expect(401);

      expect(response.body).toEqual({
        error: 'Unauthorized',
        message: 'Authentication required',
      });
    });

    it('should return paginated sessions for authenticated user', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const mockSessions = [
        createMockGameSession({ id: 'session-1' }),
        createMockGameSession({ id: 'session-2' }),
      ];

      mockPrisma.gameSession.findMany.mockResolvedValue(mockSessions);
      mockPrisma.gameSession.count.mockResolvedValue(2);

      const response = await request(baseUrl)
        .get('/api/game-sessions?page=1&limit=10')
        .expect(200);

      expect(response.body).toEqual(
        createMockPaginatedResponse(mockSessions, 2, 1, 10)
      );
      expect(mockPrisma.gameSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'user-123' },
          skip: 0,
          take: 10,
          orderBy: { createdAt: 'desc' },
        })
      );
    });

    it('should filter by gameType when provided', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      mockPrisma.gameSession.findMany.mockResolvedValue([]);
      mockPrisma.gameSession.count.mockResolvedValue(0);

      await request(baseUrl)
        .get('/api/game-sessions?gameType=CONNECT_FOUR')
        .expect(200);

      expect(mockPrisma.gameSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'user-123', gameType: 'CONNECT_FOUR' },
        })
      );
    });

    it('should filter by state when provided', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      mockPrisma.gameSession.findMany.mockResolvedValue([]);
      mockPrisma.gameSession.count.mockResolvedValue(0);

      await request(baseUrl)
        .get('/api/game-sessions?state=IN_PROGRESS')
        .expect(200);

      expect(mockPrisma.gameSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'user-123', state: 'IN_PROGRESS' },
        })
      );
    });

    it('should apply combined filters', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      mockPrisma.gameSession.findMany.mockResolvedValue([]);
      mockPrisma.gameSession.count.mockResolvedValue(0);

      await request(baseUrl)
        .get('/api/game-sessions?gameType=TIC_TAC_TOE&state=COMPLETED&page=2&limit=5')
        .expect(200);

      expect(mockPrisma.gameSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'user-123', gameType: 'TIC_TAC_TOE', state: 'COMPLETED' },
          skip: 5,
          take: 5,
        })
      );
    });

    it('should validate pagination parameters', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const response = await request(baseUrl)
        .get('/api/game-sessions?page=0&limit=101')
        .expect(400);

      expect(response.body).toEqual({
        error: 'Bad Request',
        message: expect.stringContaining('pagination'),
      });
    });

    it('should handle database errors gracefully', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      mockPrisma.gameSession.findMany.mockRejectedValue(new Error('DB Error'));

      const response = await request(baseUrl)
        .get('/api/game-sessions')
        .expect(500);

      expect(response.body).toEqual({
        error: 'Internal Server Error',
        message: 'Failed to fetch game sessions',
      });
    });
  });

  describe('POST /api/game-sessions', () => {
    const validPayload = {
      gameType: 'TIC_TAC_TOE',
      metadata: { difficulty: 'medium' },
    };

    it('should return 401 when unauthenticated', async () => {
      vi.mocked(getServerSession).mockResolvedValue(null);

      const response = await request(baseUrl)
        .post('/api/game-sessions')
        .send(validPayload)
        .expect(401);

      expect(response.body).toEqual({
        error: 'Unauthorized',
        message: 'Authentication required',
      });
    });

    it('should create a new game session with valid payload', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const createdSession = createMockGameSession({
        id: 'new-session-123',
        ...validPayload,
        userId: 'user-123',
      });

      mockPrisma.gameSession.create.mockResolvedValue(createdSession);

      const response = await request(baseUrl)
        .post('/api/game-sessions')
        .send(validPayload)
        .expect(201);

      expect(response.body).toEqual(createdSession);
      expect(mockPrisma.gameSession.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          userId: 'user-123',
          gameType: 'TIC_TAC_TOE',
          state: 'WAITING',
          currentPlayer: 'X',
          metadata: { difficulty: 'medium' },
        }),
      });
    });

    it('should validate required gameType field', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const response = await request(baseUrl)
        .post('/api/game-sessions')
        .send({ metadata: {} })
        .expect(400);

      expect(response.body).toEqual({
        error: 'Bad Request',
        message: expect.stringContaining('gameType'),
      });
    });

    it('should validate gameType enum values', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const response = await request(baseUrl)
        .post('/api/game-sessions')
        .send({ gameType: 'INVALID_GAME' })
        .expect(400);

      expect(response.body).toEqual({
        error: 'Bad Request',
        message: expect.stringContaining('gameType'),
      });
    });

    it('should validate metadata is an object', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const response = await request(baseUrl)
        .post('/api/game-sessions')
        .send({ gameType: 'TIC_TAC_TOE', metadata: 'invalid' })
        .expect(400);

      expect(response.body).toEqual({
        error: 'Bad Request',
        message: expect.stringContaining('metadata'),
      });
    });

    it('should handle rate limiting', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      // Mock rate limiter to return limited
      vi.doMock('@/lib/rate-limit', () => ({
        rateLimit: vi.fn().mockResolvedValue({ limited: true, remaining: 0 }),
      }));

      const response = await request(baseUrl)
        .post('/api/game-sessions')
        .send(validPayload)
        .expect(429);

      expect(response.body).toEqual({
        error: 'Too Many Requests',
        message: 'Rate limit exceeded. Please try again later.',
      });
    });

    it('should handle database errors during creation', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      mockPrisma.gameSession.create.mockRejectedValue(new Error('DB Error'));

      const response = await request(baseUrl)
        .post('/api/game-sessions')
        .send(validPayload)
        .expect(500);

      expect(response.body).toEqual({
        error: 'Internal Server Error',
        message: 'Failed to create game session',
      });
    });

    it('should set default values for optional fields', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const createdSession = createMockGameSession({
        gameType: 'CONNECT_FOUR',
        metadata: {},
      });

      mockPrisma.gameSession.create.mockResolvedValue(createdSession);

      await request(baseUrl)
        .post('/api/game-sessions')
        .send({ gameType: 'CONNECT_FOUR' })
        .expect(201);

      expect(mockPrisma.gameSession.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          state: 'WAITING',
          currentPlayer: 'X',
          metadata: {},
        }),
      });
    });
  });

  describe('GET /api/game-sessions/[id]', () => {
    const sessionId = 'session-123';

    it('should return 401 when unauthenticated', async () => {
      vi.mocked(getServerSession).mockResolvedValue(null);

      const response = await request(baseUrl)
        .get(`/api/game-sessions/${sessionId}`)
        .expect(401);

      expect(response.body).toEqual({
        error: 'Unauthorized',
        message: 'Authentication required',
      });
    });

    it('should return 404 when session not found', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      mockPrisma.gameSession.findUnique.mockResolvedValue(null);

      const response = await request(baseUrl)
        .get(`/api/game-sessions/${sessionId}`)
        .expect(404);

      expect(response.body).toEqual({
        error: 'Not Found',
        message: 'Game session not found',
      });
    });

    it('should return 403 when user does not own the session', async () => {
      const mockSession = createMockSession('user-123');
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const otherUserSession = createMockGameSession({
        id: sessionId,
        userId: 'user-456',
      });

      mockPrisma.gameSession.findUnique.mockResolvedValue(otherUserSession);

      const response = await request(baseUrl)
        .get(`/api/game-sessions/${sessionId}`)
        .expect(403);

      expect(response.body).toEqual({
        error: 'Forbidden',
        message: 'You do not have permission to access this game session',
      });
    });

    it('should return session when user owns it', async () => {
      const mockSession = createMockSession('user-123');
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const ownedSession = createMockGameSession({
        id: sessionId,
        userId: 'user-123',
      });

      mockPrisma.gameSession.findUnique.mockResolvedValue(ownedSession);

      const response = await request(baseUrl)
        .get(`/api/game-sessions/${sessionId}`)
        .expect(200);

      expect(response.body).toEqual(ownedSession);
    });

    it('should allow admin users to access any session', async () => {
      const mockSession = createMockSession('admin-123', 'admin@example.com', 'ADMIN');
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const otherUserSession = createMockGameSession({
        id: sessionId,
        userId: 'user-456',
      });

      mockPrisma.gameSession.findUnique.mockResolvedValue(otherUserSession);

      const response = await request(baseUrl)
        .get(`/api/game-sessions/${sessionId}`)
        .expect(200);

      expect(response.body).toEqual(otherUserSession);
    });

    it('should validate session ID format', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      const response = await request(baseUrl)
        .get('/api/game-sessions/invalid-id-format')
        .expect(400);

      expect(response.body).toEqual({
        error: 'Bad Request',
        message: expect.stringContaining('id'),
      });
    });

    it('should handle database errors', async () => {
      const mockSession = createMockSession();
      vi.mocked(getServerSession).mockResolvedValue(mockSession);

      mockPrisma.gameSession.findUnique.mockRejectedValue(new Error('DB Error'));

      const response = await request(baseUrl)
        .get(`/api/game-sessions/${sessionId}`)
        .expect(500);

      expect(response.body).toEqual({
        error: 'Internal Server Error',
        message: 'Failed to fetch game session',
      });
    });
  });

  describe('PATCH /api/game-sessions/[id]', () => {
    const sessionId = 'session-123';
    const validUpdatePayload = {
      state: 'IN_PROGRESS',
      boardState: ['X', null, 'O', null, 'X', null, 'O', null, null],