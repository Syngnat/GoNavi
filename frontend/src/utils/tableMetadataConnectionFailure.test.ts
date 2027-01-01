import { describe, expect, it } from 'vitest';

import { isTableMetadataConnectionFailure } from './tableMetadataConnectionFailure';

describe('isTableMetadataConnectionFailure', () => {
  it.each([
    '数据库连接超时：mysql db.example:3306/app：连接建立后验证失败：dial tcp 198.51.100.10:3306: i/o timeout',
    '資料庫連線逾時：mysql 127.0.0.1:3306/crm：網路逾時',
    'Database connection timed out: mysql 127.0.0.1:3306/crm: i/o timeout',
    'データベース接続がタイムアウトしました: mysql 127.0.0.1:3306/crm',
    'Zeitüberschreitung bei der Datenbankverbindung: mysql 127.0.0.1:3306/crm',
    'Тайм-аут подключения к базе данных: mysql 127.0.0.1:3306/crm',
    '连接最近失败，正在冷却中，请 29s 后重试；上次错误：dial tcp 198.51.100.10:3306: i/o timeout',
    '連線最近失敗，正在冷卻中，請於 29s 後重試',
    'The connection failed recently and is in cooldown. Retry after 29s',
    '接続は直近で失敗しており、現在クールダウン中です。',
    'Die Verbindung ist vor Kurzem fehlgeschlagen und befindet sich in einer Abkühlphase.',
    'Подключение недавно завершилось ошибкой и сейчас находится на охлаждении.',
    'dial tcp 192.168.1.240:3306: connect: no route to host',
    'dial tcp 127.0.0.1:3306: connect: connection refused',
    'ssh: handshake failed: known host key mismatch',
    'Error 1045 (28000): Access denied for user \'root\'@\'10.0.0.2\' (using password: YES)',
    'context canceled',
  ])('detects connection/availability failure: %s', (message) => {
    expect(isTableMetadataConnectionFailure(message)).toBe(true);
  });

  it.each([
    '',
    'column definitions missing',
    '未返回列定义',
    'SELECT command denied to user \'app\'@\'10.0.0.2\' for table \'columns\'',
    'permission denied for relation pg_attribute',
    'metadata lookup unsupported for this virtual table',
  ])('keeps non-connection metadata fallback for: %s', (message) => {
    expect(isTableMetadataConnectionFailure(message)).toBe(false);
  });
});
