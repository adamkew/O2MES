;; 工厂专用规则组合标准模块；use-library 在编译时展开，生产回放不再解析库名。
(factory "法兰 · 作业应用与抽检升级" 1
  (use-library "quality/sampling-v1")
  (define-rule "允许投料" "all"
    (test "frozen" "=" "false") (test "state" "=" "accepted"))
  (define-rule "本厂小批" "all" (test "qty" "<=" "10"))
  (define-operation "上料开工" 1
    (input "lot" "扫描毛坯批号" "barcode")
    (input "amount" "扫码确认数量" "positive")
    (input "receipt" "上料凭据" "text")
    (require-rule "允许投料")
    (transaction
      (effect "scan-material" (argument "input" "lot") (argument "input" "amount") (argument "input" "receipt"))
      (effect "begin-work"))
    (emit "毛坯已上料"))
  (define-application "法兰车削台" "operator"
    (define-transition "上料开工" "accepted" "running" "扫码上料并开工" "核对派工，扫描料箱批号，核实数量。"
      (guard "本厂小批")))
  (place "车间" "shop" "@factory") (place "车削线" "line" "车间")
  (place "仓库" "store" "@factory") (place "原料" "bin" "仓库") (place "成品" "bin" "仓库")
  (shift "常开" 86400000 0 86400000)
  (pool "车床" "machine") (pool "量具" "machine") (pool "操作" "skill")
  (pool "质检" "skill") (pool "仓管" "skill") (pool "班长" "skill")
  (asset "M" "车床" "车削线" "常开") (asset "Q" "量具" "车削线" "常开")
  (asset "P" "操作" "车削线" "常开") (asset "I" "质检" "车削线" "常开")
  (asset "W" "仓管" "仓库" "常开") (asset "L" "班长" "车间" "常开")
  (part "RAW" "毛坯" "件" "buy" "原料" 1)
  (part "FLANGE" "法兰" "件" "finish" "成品" 10 (need "RAW" 1))
  (stock "RAW-01" "RAW" 30)
  (recipe "A" "FLANGE"
    (op "车削" "run" 0 100 10 "-" 0 (require "车床") (require "操作")
      (consume-at "scan") (use-application "法兰车削台") (control "接单" "-" "恢复"))
    (op "精修" "run" 0 10 10 "-" 0 (require "车床") (require "操作") (control "直接" "-" "恢复"))
    (op "终检" "inspect" 0 10 10 "精修" 1 (require "量具") (require "质检")
      (inspection-plan "sample" 3 "pool") (quality-rule "抽检升级策略") (control "直接" "孔径" "恢复")))
  (execution "-" "I" "L" "孔径"
    (strategy "接单" "-" "confirmed" 180000) (strategy "直接" "-" "direct" 180000)
    (standard "孔径" "-" 1 "um" 9980 10020 "Q") (applies "孔径" "FLANGE" "终检" "A")
    (policy "恢复" "-" "unavailable" "delay" 5000 (alternative "resume" 0)))
  (operations "本地厂" "示例集团" "仓管"
    (area "生产区" "车间") (area "仓储区" "仓库")
    (physical "车床01" "M" "MC-01") (physical "量具01" "Q" "QA-01")
    (person "E1" "P" "操作员") (person "E2" "I" "检验员")
    (person "E3" "L" "班长") (person "E4" "W" "仓管员")
    (certificate "C1" "E1" "操作" 0 4102444800000) (certificate "C2" "E2" "质检" 0 4102444800000)
    (certificate "C3" "E3" "班长" 0 4102444800000) (certificate "C4" "E4" "仓管" 0 4102444800000)
    (schedule "ERP")))
