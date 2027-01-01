import React from 'react';
import { describe, expect, it } from 'vitest';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { DriverIconBadge, resolveDriverIconKey } from './DriverIconBadge';

describe('DriverIconBadge', () => {
  it('normalizes driver aliases to GoNavi database icon keys', () => {
    expect(resolveDriverIconKey('doris')).toBe('diros');
    expect(resolveDriverIconKey('postgresql')).toBe('postgres');
    expect(resolveDriverIconKey('hiveserver2')).toBe('hive');
    expect(resolveDriverIconKey('dm')).toBe('dameng');
    expect(resolveDriverIconKey('ClickHouse')).toBe('clickhouse');
  });

  it('renders official database icon assets for light-surface and dark-surface drivers', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(
        <>
          <DriverIconBadge type="hive" name="Apache Hive / HiveServer2" size="lg" />
          <DriverIconBadge type="iotdb" name="Apache IoTDB" size="sm" />
          <DriverIconBadge type="doris" name="Doris" size="sm" />
        </>,
      );
    });

    const hiveBadge = renderer.root.findByProps({ 'data-driver-icon': 'hive' });
    expect(hiveBadge.props.className).toContain('is-lg');
    expect(hiveBadge.props.className).not.toContain('is-dark-bg');
    expect(hiveBadge.findByType('img').props.src).toBeTruthy();

    const iotdbBadge = renderer.root.findByProps({ 'data-driver-icon': 'iotdb' });
    expect(iotdbBadge.props.className).toContain('is-dark-bg');
    expect(iotdbBadge.findByType('img').props.src).toContain('iotdb.svg');

    const dorisBadge = renderer.root.findByProps({ 'data-driver-icon': 'diros' });
    expect(dorisBadge.findByType('img').props.src).toContain('diros.svg');
  });

  it('falls back to monogram for unknown drivers or image load errors', () => {
    let renderer!: ReactTestRenderer;
    act(() => {
      renderer = create(<DriverIconBadge type="mystery-db" name="Mystery DB" tone="ok" />);
    });
    expect(renderer.root.findByProps({ className: 'driver-manager-monogram is-tone-ok' }).children).toEqual(['MD']);

    act(() => {
      renderer.update(<DriverIconBadge type="clickhouse" name="ClickHouse" tone="warning" />);
    });
    const img = renderer.root.findByType('img');
    act(() => {
      img.props.onError();
    });
    expect(renderer.root.findByProps({ className: 'driver-manager-monogram is-tone-warning' }).children).toEqual(['CH']);
  });
});
