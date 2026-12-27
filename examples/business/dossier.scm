;; 同一应用引用已批准的工位标准、本站组合动作和独立质量审理。
;; 单据只确认资料交接，不代替三者的现场操作。
(factory "常州 · 批次资料交接" 1
  (place "车间" "shop" "@factory") (place "机加线" "line" "车间")
  (place "仓库" "store" "@factory") (place "原料" "bin" "仓库") (place "成品" "bin" "仓库")
  (shift "全天" 86400000 0 86400000)
  (pool "机台" "machine") (pool "量具" "machine") (pool "测色" "machine")
  (pool "加工" "skill") (pool "检验" "skill") (pool "审理" "skill") (pool "仓管" "skill")
  (asset "C" "机台" "机加线" "全天") (asset "G" "量具" "机加线" "全天") (asset "D" "测色" "机加线" "全天")
  (asset "OP" "加工" "机加线" "全天") (asset "QA" "检验" "机加线" "全天")
  (asset "MRB" "审理" "车间" "全天") (asset "WH" "仓管" "仓库" "全天")
  (part "RAW" "毛坯" "件" "buy" "原料" 1) (part "BUSH" "衬套" "件" "finish" "成品" 2 (need "RAW" 1))
  (stock "BOX-A" "RAW" 8)
  (define-operation "核数打标" 1
    (input "barcode" "在制批号" "barcode") (input "count" "点数" "positive") (input "ref" "点数凭据" "text")
    (transaction (effect "check-wip" (argument "input" "barcode") (argument "input" "count") (argument "input" "ref"))
                 (effect "begin-work")) (emit "打标数量已核对"))
  (define-application "打标台" "operator"
    (define-transition "核数打标" "accepted" "running" "核数打标" "复扫批号，实点件数。"))
  (recipe "A" "BUSH"
    (op "车削" "run" 0 5 2 "-" 0 (require "机台") (require "加工")
      (dose "RAW" 1 "scan") (control "接单" "-" "恢复") (apply-standard "material/scan-start-v1" "operator"))
    (op "打标" "run" 0 2 2 "-" 0 (require "机台") (require "加工") (control "接单" "-" "恢复") (use-application "打标台"))
    (op "终检" "inspect" 0 5 2 "-" 0 (require "量具") (require "检验")
      (inspection-plan "all" 1 "fixed") (control "直接" "内径" "恢复")))
  (execution "-" "QA" "MRB" "内径"
    (strategy "接单" "-" "confirmed" 180000) (strategy "直接" "-" "direct" 180000)
    (standard "内径" "-" 1 "um" 9980 10020 "G") (applies "内径" "BUSH" "终检" "A")
    (standard "色差" "-" 1 "mDE" 0 1000 "D") (apply-standard "quality/nonconformance-v1" "OP" "色差" 0)
    (policy "恢复" "-" "unavailable" "delay" 5000 (alternative "resume" 0)))
  (operations "常州厂" "精工集团" "仓管"
    (area "加工区" "车间") (area "仓储区" "仓库")
    (physical "车床" "C" "CZ-C") (physical "内径仪" "G" "CZ-G") (physical "色差仪" "D" "CZ-D")
    (person "E1" "OP" "车工") (person "E2" "QA" "检验员") (person "E3" "MRB" "审理员") (person "E4" "WH" "仓管员")
    (certificate "C1" "E1" "加工" 0 4102444800000) (certificate "C2" "E2" "检验" 0 4102444800000)
    (certificate "C3" "E3" "审理" 0 4102444800000) (certificate "C4" "E4" "仓管" 0 4102444800000)
    (schedule "ERP"))
  (business-app "DOSSIER" 1 "批次资料交接"
    (app-object "PACK" "随工资料单"
      (app-field "incident" "质量案号" "header" "case") (app-field "owner" "交付班组" "header" "text")
      (app-field "sn" "成品序列号" "line" "serial") (app-field "copies" "记录份数" "line" "positive"))
    (app-state "新建" "initial" "录单") (app-state "待核对" "work" "核对")
    (app-state "待补充" "work" "核对") (app-state "待批准" "work" "核对") (app-state "已归档" "approved" "核对")
    (app-task "整理" "operator" "加工" "OP" "assigned") (app-task "清点" "inspector" "检验" "-" "handoff")
    (app-task "补充" "operator" "加工" "OP" "handoff") (app-task "签收" "planner" "审理" "MRB" "independent")
    (app-edge "提交" "提交随工资料" "新建" "待核对" "整理" "normal" "all"
      (app-test "lines" "-" "=" "2")
      (app-link "standard" "material/scan-start-v1" "A" "车削" "齐套投料开工" 1)
      (app-link "operation" "打标台" "A" "打标" "核数打标" 1))
    (app-edge "退回" "退回补充依据" "待核对" "待补充" "清点" "exception" "all")
    (app-edge "补记" "登记补充依据" "待补充" "待核对" "补充" "normal" "all")
    (app-edge "核对" "清点无误" "待核对" "待批准" "清点" "normal" "all"
      (app-test "sum" "copies" ">=" "2") (app-test "lines" "-" "=" "2"))
    (app-edge "归档" "独立签收归档" "待批准" "已归档" "签收" "normal" "all"
      (app-link "case" "quality/nonconformance-v1" "-" "-" "close" 1))
    (app-page "录单" "整理随工资料" "stack" (app-block "job" "关联工单") (app-block "form" "批次资料")
      (app-block "lines" "逐件记录") (app-block "proofs" "车削与打标实绩") (app-block "actions" "提交"))
    (app-page "核对" "清点与签收" "columns" (app-block "form" "单据摘要") (app-block "job" "关联工单")
      (app-block "lines" "逐件记录") (app-block "proofs" "制造实绩") (app-block "history" "交接记录")
      (app-block "query" "查找同类单据") (app-block "list" "单据列表") (app-block "actions" "办理"))))
