import { t as defaultTranslate, type I18nParams } from '../i18n';
import { resolveDataSourceType } from './dataSourceCapabilities';

export type MessageConsumeMode = 'stream' | 'pull-preview';
export type MessageConsumeSourceType = 'mqtt' | 'kafka' | 'rocketmq' | 'rabbitmq' | 'pulsar';
export type MessageConsumeStartOffset = 'earliest' | 'latest';

type MessageConsumeConnectionLike = {
  type?: string;
  driver?: string;
  oceanBaseProtocol?: string;
  database?: string;
  uri?: string;
  connectionParams?: string;
} | null | undefined;

export type MessageConsumeDraft = {
  destination: string;
  limit: number;
  /** MQTT only. The backend query grammar accepts QOS 0/1/2. */
  qos?: number;
  /** Legacy Kafka drafts may still carry a group; previews ignore it and never join a group. */
  consumerGroup?: string;
  /**
   * 时间筛选（Kafka 等按时间定位的源）。`from`/`to` 是毫秒时间戳。
   * Kafka 没有服务端时间过滤：后端先用 ListOffsets 把时间换成每个分区的
   * 起始 offset，再往后读到上界为止，所以这是真实的服务端筛选而不是
   * 只过滤本地已拉取的窗口。
   */
  timeFrom?: number;
  timeTo?: number;
  /**
   * 同时拉取完整 payload。默认只取元数据（时间/partition/offset/key/大小/2 KiB
   * 预览），因为一条消息可能是十几 MB，列表帧会被撑爆；勾上后按同样条件取 value。
   */
  includeValue?: boolean;
};

export type MessageConsumeEffectiveSettings = {
  qos?: 0 | 1 | 2;
  fetchWaitMs?: number;
  cleanSession?: boolean;
  consumerGroup?: string;
  tagExpression?: string;
  startOffset?: MessageConsumeStartOffset;
  vhost?: string;
};

export type MessageConsumeProfile = {
  type: MessageConsumeSourceType;
  mode: MessageConsumeMode;
  transportLabel: string;
  destinationLabel: string;
  destinationPlaceholder: string;
  destinationRequiredMessage: string;
  actionLabel: string;
  alertMessage: string;
  showConsumerGroup: boolean;
  consumerGroupEditable: boolean;
  showQos: boolean;
  qosEditable: boolean;
  showFetchWait: boolean;
  showCleanSession: boolean;
  showTagExpression: boolean;
  showStartOffset: boolean;
  /** 仅 Kafka：支持按消息时间筛选（服务端用 ListOffsets 换成 offset）。 */
  showTimeRange: boolean;
  showVhost: boolean;
  /** RabbitMQ Management API previews use ack_requeue_true. */
  requeueAfterRead: boolean;
  effectiveSettings: MessageConsumeEffectiveSettings;
};

export type MessageConsumeCommand = {
  commandText: string;
  destinationLabel: string;
  mode: MessageConsumeMode;
};

export type MessageConsumeTranslate = (key: string, params?: I18nParams) => string;

// 列表预览只请求元数据列：payload 可能有十几 MB，放进列表帧会让驱动代理的单帧超限，
// 整条预览流会因此中断。完整内容由详情查询按 partition + offset 拉取。
// value_preview 是后端截断的 2 KiB 前缀，只用于列表搜索。
export const KAFKA_MESSAGE_METADATA_COLUMNS = 'timestamp, partition, offset, key, value_size, value_preview';

const DEFAULT_LIMIT = 500;
// 上限从 1000 放到 100000：真实排查经常需要跨过一个抖动窗口。驱动侧有字节预算和
// 服务端分批读取兜底，不会因为条数大就一次拉爆内存。
export const MAX_CONSUME_LIMIT = 100000;
const DEFAULT_MQTT_FETCH_WAIT_MS = 4000;
const MAX_MQTT_FETCH_WAIT_MS = 30000;
const MQTT_MAX_UTF8_BYTES = 65535;
const KAFKA_MAX_TOPIC_LENGTH = 249;
const DEFAULT_NAME_MAX_UTF8_BYTES = 255;

const MESSAGE_CONSUME_TYPES = new Set<MessageConsumeSourceType>([
  'mqtt',
  'kafka',
  'rocketmq',
  'rabbitmq',
  'pulsar',
]);

const resolveMessageConsumeType = (
  config: MessageConsumeConnectionLike,
): MessageConsumeSourceType | null => {
  const resolved = resolveDataSourceType(config as any) as MessageConsumeSourceType;
  return MESSAGE_CONSUME_TYPES.has(resolved) ? resolved : null;
};

const mergeSearchParams = (target: URLSearchParams, source: unknown): void => {
  const text = String(source ?? '').trim();
  if (!text) return;
  const query = text.includes('?') ? text.slice(text.indexOf('?') + 1) : text;
  new URLSearchParams(query.replace(/^\?/, '')).forEach((value, key) => {
    if (String(key || '').trim()) target.set(key, value);
  });
};

const resolveConnectionParams = (config: MessageConsumeConnectionLike): URLSearchParams => {
  const params = new URLSearchParams();
  if (!config) return params;
  mergeSearchParams(params, config.uri);
  mergeSearchParams(params, config.connectionParams);
  return params;
};

const firstParam = (params: URLSearchParams, keys: string[]): string => {
  for (const key of keys) {
    const value = String(params.get(key) || '').trim();
    if (value) return value;
  }
  return '';
};

const firstListValue = (value: unknown): string => (
  String(value ?? '')
    .split(/[,;\r\n]/)
    .map((item) => item.trim())
    .find(Boolean) || ''
);

const decodeURIPath = (uri: unknown): string => {
  const text = String(uri ?? '').trim();
  if (!text) return '';
  try {
    const pathname = new URL(text).pathname.replace(/^\//, '');
    return decodeURIComponent(pathname).trim();
  } catch {
    return '';
  }
};

const normalizeStartOffset = (value: unknown): MessageConsumeStartOffset => {
  switch (String(value ?? '').trim().toLowerCase()) {
    case 'latest':
    case 'last':
    case 'newest':
    case 'end':
      return 'latest';
    default:
      return 'earliest';
  }
};

const parseBoolean = (value: unknown, fallback: boolean): boolean => {
  const normalized = String(value ?? '').trim().toLowerCase();
  if (!normalized) return fallback;
  return ['1', 'true', 'yes', 'on', 'required'].includes(normalized);
};

const parseMQTTQoS = (value: unknown): 0 | 1 | 2 => {
  const qos = Number(value);
  return Number.isInteger(qos) && qos >= 0 && qos <= 2 ? qos as 0 | 1 | 2 : 0;
};

const parseMQTTFetchWaitMs = (params: URLSearchParams): number => {
  const millisecondText = firstParam(params, [
    'fetchWaitMs',
    'fetch_wait_ms',
    'waitMs',
    'wait_ms',
  ]);
  if (millisecondText) {
    const value = Number(millisecondText);
    if (Number.isInteger(value) && value > 0) {
      return Math.min(value, MAX_MQTT_FETCH_WAIT_MS);
    }
  }

  const secondText = firstParam(params, ['fetchWait', 'wait']);
  if (secondText) {
    const value = Number(secondText);
    if (Number.isInteger(value) && value > 0) {
      return Math.min(value * 1000, MAX_MQTT_FETCH_WAIT_MS);
    }
  }
  return DEFAULT_MQTT_FETCH_WAIT_MS;
};

const resolveRabbitMQVhost = (config: MessageConsumeConnectionLike): string => {
  const configured = String(config?.database || '').trim();
  if (configured) return configured;
  const path = decodeURIPath(config?.uri);
  return path || '/';
};

export const resolveMessageConsumeProfile = (
  config: MessageConsumeConnectionLike,
  translate: MessageConsumeTranslate = defaultTranslate,
): MessageConsumeProfile | null => {
  const type = resolveMessageConsumeType(config);
  if (!type) return null;
  const params = resolveConnectionParams(config);

  if (type === 'mqtt') {
    const qos = parseMQTTQoS(firstParam(params, ['qos']));
    return {
      type,
      mode: 'stream',
      transportLabel: 'MQTT',
      destinationLabel: translate('message_consume.field.destination.topic_filter'),
      destinationPlaceholder: translate('message_consume.presentation.mqtt.destination_placeholder'),
      destinationRequiredMessage: translate('message_consume.presentation.mqtt.destination_required'),
      actionLabel: translate('message_consume.action.subscribe'),
      alertMessage: translate('message_consume.presentation.mqtt.alert'),
      showConsumerGroup: false,
      consumerGroupEditable: false,
      showQos: true,
      qosEditable: true,
      showFetchWait: true,
      showCleanSession: true,
      showTagExpression: false,
      showStartOffset: false,
      showTimeRange: false,
      showVhost: false,
      requeueAfterRead: false,
      effectiveSettings: {
        qos,
        fetchWaitMs: parseMQTTFetchWaitMs(params),
        cleanSession: parseBoolean(
          firstParam(params, ['cleanSession', 'clean_session']),
          true,
        ),
      },
    };
  }

  if (type === 'kafka' || type === 'pulsar') {
    // Kafka 预览按分区直读、不提交消费进度，不加入 consumer group：加入会触发 rebalance，
    // 影响正在消费的业务。因此不展示消费者组输入，避免「填了不生效」。
    return {
      type,
      mode: 'pull-preview',
      transportLabel: type === 'pulsar' ? 'Apache Pulsar' : 'Kafka',
      destinationLabel: translate('message_consume.field.destination.topic'),
      destinationPlaceholder: translate(`message_consume.presentation.${type}.destination_placeholder`),
      destinationRequiredMessage: translate('message_consume.presentation.topic_required'),
      actionLabel: translate('message_consume.action.consume_preview'),
      alertMessage: translate(`message_consume.presentation.${type}.alert`),
      showConsumerGroup: false,
      consumerGroupEditable: false,
      showQos: false,
      qosEditable: false,
      showFetchWait: false,
      showCleanSession: false,
      showTagExpression: false,
      showStartOffset: true,
      showTimeRange: type === 'kafka',
      showVhost: false,
      requeueAfterRead: false,
      effectiveSettings: {
        startOffset: normalizeStartOffset(firstParam(params, [
          'startOffset',
          'start_offset',
          'offsetReset',
          'auto.offset.reset',
        ]) || (type === 'pulsar' ? 'earliest' : 'latest')),
      },
    };
  }

  if (type === 'rocketmq') {
    const tagExpression = firstParam(params, [
      'tag',
      'tags',
      'tagExpression',
      'tag_expression',
      'selector',
      'selectorExpression',
      'selector_expression',
    ]) || '*';
    return {
      type,
      mode: 'pull-preview',
      transportLabel: 'RocketMQ',
      destinationLabel: translate('message_consume.field.destination.topic'),
      destinationPlaceholder: translate('message_consume.presentation.rocketmq.destination_placeholder'),
      destinationRequiredMessage: translate('message_consume.presentation.topic_required'),
      actionLabel: translate('message_consume.action.consume_preview'),
      alertMessage: translate('message_consume.presentation.rocketmq.alert'),
      showConsumerGroup: true,
      consumerGroupEditable: false,
      showQos: false,
      qosEditable: false,
      showFetchWait: false,
      showCleanSession: false,
      showTagExpression: true,
      showStartOffset: true,
      showTimeRange: false,
      showVhost: false,
      requeueAfterRead: false,
      effectiveSettings: {
        consumerGroup: firstParam(params, [
          'groupId',
          'group_id',
          'consumerGroup',
          'consumer_group',
        ]),
        tagExpression,
        startOffset: normalizeStartOffset(firstParam(params, [
          'startOffset',
          'start_offset',
        ])),
      },
    };
  }

  return {
    type,
    mode: 'pull-preview',
    transportLabel: 'RabbitMQ',
    destinationLabel: translate('message_consume.field.destination.queue'),
    destinationPlaceholder: translate('message_consume.presentation.rabbitmq.destination_placeholder'),
    destinationRequiredMessage: translate('message_consume.presentation.rabbitmq.destination_required'),
    actionLabel: translate('message_consume.action.pull_preview'),
    alertMessage: translate('message_consume.presentation.rabbitmq.alert'),
    showConsumerGroup: false,
    consumerGroupEditable: false,
    showQos: false,
    qosEditable: false,
    showFetchWait: false,
    showCleanSession: false,
    showTagExpression: false,
    showStartOffset: false,
    showTimeRange: false,
    showVhost: true,
    requeueAfterRead: true,
    effectiveSettings: {
      vhost: resolveRabbitMQVhost(config),
    },
  };
};

const resolveDefaultDestination = (
  config: MessageConsumeConnectionLike,
  explicitDestination: unknown,
): string => {
  const explicit = String(explicitDestination ?? '').trim();
  if (explicit) return explicit;

  const type = resolveMessageConsumeType(config);
  const params = resolveConnectionParams(config);
  if (type === 'rabbitmq') {
    return firstParam(params, ['defaultQueue', 'default_queue', 'queue']);
  }

  const database = String(config?.database || '').trim();
  if (database) return database;
  if (type === 'mqtt') {
    return firstParam(params, ['defaultTopic', 'default_topic', 'topic'])
      || firstListValue(firstParam(params, ['topics', 'topicFilters', 'topic_filters']))
      || decodeURIPath(config?.uri);
  }
  if (type === 'kafka' || type === 'rocketmq' || type === 'pulsar') {
    return firstParam(params, ['topic', 'defaultTopic', 'default_topic'])
      || decodeURIPath(config?.uri);
  }
  return '';
};

export const createDefaultMessageConsumeDraft = (
  config: MessageConsumeConnectionLike,
  destination = '',
): MessageConsumeDraft => {
  const type = resolveMessageConsumeType(config);
  const params = resolveConnectionParams(config);
  const draft: MessageConsumeDraft = {
    destination: resolveDefaultDestination(config, destination),
    limit: DEFAULT_LIMIT,
  };
  if (type === 'mqtt') {
    draft.qos = parseMQTTQoS(firstParam(params, ['qos']));
  }
  return draft;
};

const utf8ByteLength = (value: string): number => {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return encodeURIComponent(value).replace(/%[0-9A-F]{2}|./gi, 'x').length;
};

const throwTranslated = (
  translate: MessageConsumeTranslate,
  key: string,
  params?: I18nParams,
): never => {
  throw new Error(translate(key, params));
};

const assertSafeQuotedValue = (
  value: string,
  field: 'destination',
  translate: MessageConsumeTranslate,
): void => {
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throwTranslated(translate, `message_consume.error.${field}_control_character`);
  }
  // The current MQ parsers accept quoted identifiers but do not understand a
  // doubled-quote escape. Rejecting quotes is safer than generating ambiguous SQL.
  if (value.includes('"')) {
    throwTranslated(translate, `message_consume.error.${field}_unsupported_quote`);
  }
};

const assertMQTTTopicFilter = (
  filter: string,
  translate: MessageConsumeTranslate,
): void => {
  if (utf8ByteLength(filter) > MQTT_MAX_UTF8_BYTES) {
    throwTranslated(translate, 'message_consume.error.destination_too_long');
  }
  const levels = filter.split('/');
  for (let index = 0; index < levels.length; index += 1) {
    const level = levels[index];
    if ((level.includes('+') && level !== '+')
      || (level.includes('#') && (level !== '#' || index !== levels.length - 1))) {
      throwTranslated(translate, 'message_consume.error.mqtt_topic_filter_invalid');
    }
  }
  if (levels[0] === '$share') {
    const group = levels[1] || '';
    if (levels.length < 3 || !group || group.includes('+') || group.includes('#')) {
      throwTranslated(translate, 'message_consume.error.mqtt_topic_filter_invalid');
    }
  }
};

const assertDestination = (
  type: MessageConsumeSourceType,
  rawDestination: unknown,
  translate: MessageConsumeTranslate,
): string => {
  const destination = String(rawDestination ?? '').trim();
  if (!destination) {
    throwTranslated(translate, 'message_consume.error.destination_required');
  }
  assertSafeQuotedValue(destination, 'destination', translate);

  if (type === 'mqtt') {
    assertMQTTTopicFilter(destination, translate);
  } else if (type === 'kafka') {
    if (destination.length > KAFKA_MAX_TOPIC_LENGTH
      || destination === '.'
      || destination === '..'
      || !/^[A-Za-z0-9._-]+$/.test(destination)) {
      throwTranslated(translate, 'message_consume.error.kafka_topic_invalid');
    }
  } else if (utf8ByteLength(destination) > DEFAULT_NAME_MAX_UTF8_BYTES) {
    throwTranslated(translate, 'message_consume.error.destination_too_long');
  }
  return destination;
};

const assertLimit = (
  rawLimit: unknown,
  translate: MessageConsumeTranslate,
): number => {
  const limit = rawLimit === undefined ? DEFAULT_LIMIT : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CONSUME_LIMIT) {
    throwTranslated(translate, 'message_consume.error.limit_invalid', { max: MAX_CONSUME_LIMIT });
  }
  return limit;
};

const resolveMQTTDraftQoS = (
  config: MessageConsumeConnectionLike,
  rawQoS: unknown,
  translate: MessageConsumeTranslate,
): 0 | 1 | 2 => {
  const value = rawQoS === undefined
    ? resolveMessageConsumeProfile(config)?.effectiveSettings.qos ?? 0
    : Number(rawQoS);
  if (!Number.isInteger(value) || value < 0 || value > 2) {
    throwTranslated(translate, 'message_consume.error.qos_invalid');
  }
  return value as 0 | 1 | 2;
};

/**
 * 组装 Kafka 的时间窗口谓词。
 *
 * 后端只接受 WHERE timestamp 的范围（用 ListOffsets 换成 offset）；把时间写成
 * 'YYYY-MM-DD HH:mm:ss' 而不是 epoch，既方便人看命令，后端两种都支持。
 */
export const buildKafkaTimeWhere = (draft: MessageConsumeDraft | undefined): string => {
  const from = Number(draft?.timeFrom);
  const to = Number(draft?.timeTo);
  const hasFrom = Number.isFinite(from) && from > 0;
  const hasTo = Number.isFinite(to) && to > 0;
  if (!hasFrom && !hasTo) return '';
  const conditions: string[] = [];
  if (hasFrom) conditions.push(`timestamp >= '${formatKafkaTimeLiteral(from)}'`);
  if (hasTo) conditions.push(`timestamp <= '${formatKafkaTimeLiteral(to)}'`);
  return ` WHERE ${conditions.join(' AND ')}`;
};

const formatKafkaTimeLiteral = (millis: number): string => {
  const date = new Date(millis);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
};

export const buildMessageConsumeCommand = (
  config: MessageConsumeConnectionLike,
  draft: MessageConsumeDraft,
  translate: MessageConsumeTranslate = defaultTranslate,
): MessageConsumeCommand => {
  const profile = resolveMessageConsumeProfile(config, translate);
  if (!profile) {
    return throwTranslated(translate, 'message_consume.error.unsupported_type', {
      type: resolveDataSourceType(config as any) || 'unknown',
    });
  }

  const destination = assertDestination(profile.type, draft?.destination, translate);
  const limit = assertLimit(draft?.limit, translate);
  let commandText: string;

  switch (profile.type) {
    case 'mqtt': {
      const qos = resolveMQTTDraftQoS(config, draft?.qos, translate);
      commandText = `CONSUME FROM "${destination}" QOS ${qos} LIMIT ${limit};`;
      break;
    }
    case 'kafka': {
      // 列表只取元数据（时间 / partition / offset / key / 大小）：payload 可能有十几 MB，
      // 放进列表帧会让驱动代理单帧超限、预览流中断；完整内容在点击消息时按需拉取。
      // 起始位置写进命令：后端未配置时默认从最早读，与界面展示的「最新位置」不一致。
      const start = profile.effectiveSettings.startOffset === 'latest' ? 'LATEST' : 'EARLIEST';
      // 勾选「同时取 value」时才把 value 加进投影，否则仍走元数据轻量路径。
      const columns = draft?.includeValue ? `timestamp, partition, offset, key, value, value_size` : KAFKA_MESSAGE_METADATA_COLUMNS;
      const where = buildKafkaTimeWhere(draft);
      commandText = `SELECT ${columns} FROM "${destination}" ${start}${where} LIMIT ${limit};`;
      break;
    }
    case 'rocketmq':
      commandText = `CONSUME FROM "${destination}" LIMIT ${limit};`;
      break;
    case 'pulsar':
      commandText = `CONSUME FROM "${destination}" ${profile.effectiveSettings.startOffset === 'latest' ? 'LATEST' : 'EARLIEST'} LIMIT ${limit};`;
      break;
    case 'rabbitmq':
      commandText = `SELECT * FROM "${destination}" LIMIT ${limit};`;
      break;
  }

  return {
    commandText,
    destinationLabel: destination,
    mode: profile.mode,
  };
};
