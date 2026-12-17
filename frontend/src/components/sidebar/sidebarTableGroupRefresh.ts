// 解析「表」分组右键刷新时应重载的目标节点：
// - schema 懒加载模式下仅刷新所属 schema 节点，避免整库折叠；
// - 其余模式刷新所属数据库节点，并剥离 object-group 的 groupKey。
export const resolveSidebarTableGroupRefreshTarget = (node: any): any | null => {
  const groupData = node?.dataRef;
  if (!groupData?.id || !groupData?.dbName) return null;
  if (groupData.schemaLazy && groupData.schemaName) {
    return {
      key: String(node.key).replace(/-tables$/, ''),
      type: 'object-group',
      dataRef: { ...groupData, groupKey: 'schema' },
    };
  }
  const { groupKey: _groupKey, ...databaseDataRef } = groupData;
  return {
    key: `${groupData.id}-${groupData.dbName}`,
    dataRef: databaseDataRef,
  };
};
