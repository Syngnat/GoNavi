import {
  BUILTIN_AI_DATABASE_TOOL_INFO,
  localizeBuiltinDatabaseToolInfo,
} from "./aiBuiltinDatabaseToolInfo";
import {
  BUILTIN_AI_INSPECTION_TOOL_INFO,
  localizeBuiltinInspectionToolInfo,
} from "./aiBuiltinInspectionToolInfo";
import {
  BUILTIN_AI_PHASE2_TOOL_INFO,
  localizeBuiltinPhase2ToolInfo,
} from "./aiBuiltinPhase2ToolInfo";

export type {
  AIChatToolDefinition,
  AIBuiltinToolInfo,
} from "./aiBuiltinToolInfo.types";

export const BUILTIN_AI_TOOL_INFO = [
  ...BUILTIN_AI_DATABASE_TOOL_INFO,
  ...BUILTIN_AI_PHASE2_TOOL_INFO,
  ...BUILTIN_AI_INSPECTION_TOOL_INFO,
];

export const localizeBuiltinAIToolInfo = (
  t?: (key: string) => string,
) => [
  ...localizeBuiltinDatabaseToolInfo(t),
  ...localizeBuiltinPhase2ToolInfo(t),
  ...localizeBuiltinInspectionToolInfo(t),
];
