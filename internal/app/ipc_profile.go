package app

import (
	"encoding/json"
	"os"
	"strings"
	"time"

	"GoNavi-Wails/internal/connection"
)

// ipcProfileEnabled 控制热点查询绑定的「链路分解」埋点（Q=主查询 / E=编码 / B=链路其余）。
//
// 默认开启：EncodeMs 是前端日志面板区分「SQL 慢」与「序列化慢」的唯一数据源，
// 关掉会让那一列恒为 0，反而误导排障。GONAVI_IPC_PROFILE=0 可关闭。
//
// 普通查询需要单独编码才能测量。Compact 入口复用返回载荷的编码耗时。
//
// 变量名沿用本仓库的 GONAVI_ 前缀（yxdb 参考实现用的是 YXDB_IPC_PROFILE，
// 那是它的品牌前缀，不适用于本仓库）。
var ipcProfileEnabled = strings.TrimSpace(os.Getenv("GONAVI_IPC_PROFILE")) != "0"

// ipcProfileMaxCells 重复编码测量的单元格（行×列）上限，超过则跳过 E 值测量。
//
// 这份上限保护的是低配机：测量成本与被编码的结构规模成正比，而超大结果集
// 本来就要走压缩通道（encodeCompactQueryResult 会自己量出真实编码耗时），
// 在这里再量一遍未压缩形态纯属浪费。E 保持 0，前端按「未采集」显示。
const ipcProfileMaxCells = 500000

// 普通查询在返回前完成全部计时。Compact 入口在编码载荷时采集编码耗时。
func attachQueryTimings(result *connection.QueryResult, queryExecutionDuration time.Duration, connWaitMs int64) {
	multiQueryPlain.attachTimings(result, queryExecutionDuration, connWaitMs)
}

func (format multiQueryFormat) attachTimings(result *connection.QueryResult, queryExecutionDuration time.Duration, connWaitMs int64) {
	if result == nil {
		return
	}
	result.DurationMs = durationMilliseconds(queryExecutionDuration)
	// MainQueryMs 与 DurationMs 同源：GoNavi 的 queryExecutionDuration 只包住驱动调用，
	// 本身已是「不含建连与编码」的纯查询耗时。单独留字段是为了让前端按
	// Q（主查询）/ E（编码）/ 其余（链路）三段取值时，不必复用 durationMs 的语义。
	result.MainQueryMs = result.DurationMs
	result.ConnWaitMs = connWaitMs
	if format == multiQueryPlain {
		profileQueryResultEncode(result)
	}
}

// profileQueryResultEncode 测量 result 的 JSON 编码耗时（微秒）并写回 result.EncodeMs。
//
// 传入指针而不是值：EncodeMs 要落回调用方那个命名返回值，值传递会丢改动。
func profileQueryResultEncode(result *connection.QueryResult) {
	if result == nil || !shouldProfileQueryResult(*result) {
		return
	}
	measureQueryResultEncode(result, time.Now)
}

func shouldProfileQueryResult(result connection.QueryResult) bool {
	return ipcProfileEnabled && shouldMeasureEncode(summarizeResultShape(result))
}

// measureQueryResultEncode keeps the real clock in production while allowing
// deterministic tests of elapsed-time recording, including sub-microsecond zero.
func measureQueryResultEncode(result *connection.QueryResult, now func() time.Time) {
	startedAt := now()
	_, err := json.Marshal(result)
	result.EncodeMs = now().Sub(startedAt).Microseconds()
	if err != nil {
		// 无法编码的结构在 Wails 侧同样会失败；绑定层不重复报错，但也谈不上
		// 「有载荷的编码耗时」，因此清 0 表示未采集，而不是报一个失败的耗时。
		result.EncodeMs = 0
	}
}

// shouldMeasureEncode 判定给定规模的结果是否值得再付一次全量 JSON 编码。
//
// 抽成纯函数是为了让上限逻辑可单测：真造一个超过 50 万单元格的结果来触发边界，
// 光测试数据就要占上百 MB，得不偿失。
func shouldMeasureEncode(rows int, columns int) bool {
	if rows <= 0 || columns <= 0 {
		// 形状未知（如影响行数这类小结构）不需要拦，照常测量。
		return true
	}
	return rows*columns <= ipcProfileMaxCells
}

// summarizeResultShape 统计结果里的行数与最大列数。
//
// 只认两种实际存在的 Data 形态：多结果集 []ResultSetData 与单结果集 []map。
// 其它形态（如 map[string]int64 的影响行数）规模恒小，返回零值即「不拦截测量」。
func summarizeResultShape(result connection.QueryResult) (rows int, columns int) {
	switch data := result.Data.(type) {
	case []connection.ResultSetData:
		for index := range data {
			rows += len(data[index].Rows)
			if count := len(data[index].Columns); count > columns {
				columns = count
			}
		}
	case []map[string]interface{}:
		rows = len(data)
		if len(data) > 0 {
			columns = len(data[0])
		}
	}
	return rows, columns
}
