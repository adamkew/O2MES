;; Static modules. (use-library "...") imports definitions, not a file path.
(;; These protocols span dispatches. Their reducers are part of the
 ;; versioned kernel, not actions that can be invoked on a run token.
 ("quality/nonconformance-v1" (protocol case-standard "成品不合格品审理" "execution"
   "隔离 → 调查 → 逐件双特性实测 → 提议 → 独立复核 → 返工复检、报废或放行 → 结案。让步只限次要特性。"))
 ("material/line-kit-v1" (protocol kit-standard "工序配送与退换批" "run"
   "按工序备料 → 复扫来源、实点并确认交接点 → 齐套后派工。退料须退清；换入批需重新送达。"))
 ("quality/first-article-v1" (protocol first-standard "首件拒收与整改复检" "first"
   "逐件实测 → 独立判定；拒收后登记整改凭据 → 新令牌重新实测，合格才放行后续批。"))
 ("quality/sampling-v1"
   (define-rule "抽样发现不合格" "all"
     (test "sampling" "=" "sample") (test "failed" ">" "0"))
   (define-quality-rule "抽检升级策略" 1 "mandatory" "抽样发现不合格" "expand-all"))
 ("material/scan-start-v1"
   ;; Count physical source slices, not BOM lines. One SKU may span reels.
   (define-rule "扫码条件满足" "all" (test "frozen" "=" "false") (test "verified" "=" "true")
     (test "pendingSlots" "=" "0"))
   (define-rule "还有其他批次" "all" (test "pendingScans" ">" "1"))
   (define-rule "最后一个批次" "all" (test "pendingScans" "=" "1"))
   (define-rule "本工序无需再投" "all" (test "pendingScans" "=" "0"))
   (define-operation "核对来源批" 1
     (input "lot" "来源批号" "barcode") (input "amount" "本批数量" "positive") (input "receipt" "扫码凭据" "text")
     (require-rule "扫码条件满足") (require-rule "还有其他批次")
     (transaction (effect "scan-material" (argument "input" "lot") (argument "input" "amount") (argument "input" "receipt")))
     (emit "来源已核对"))
   (define-operation "齐套投料开工" 1
     (input "lot" "来源批号" "barcode") (input "amount" "本批数量" "positive") (input "receipt" "扫码凭据" "text")
     (require-rule "扫码条件满足") (require-rule "最后一个批次")
     (transaction (effect "scan-material" (argument "input" "lot") (argument "input" "amount") (argument "input" "receipt"))
       (effect "begin-work")) (emit "扫码投料完成"))
   (define-operation "已投料续作" 1 (require-rule "扫码条件满足") (require-rule "本工序无需再投")
     (transaction (effect "begin-work")) (emit "未重复投料"))
   (define-application "齐套投料台" "operator+edge"
     (define-transition "核对来源批" "accepted" "accepted" "逐批核对" "核对料箱批号与实领数量。尚未齐套，不扣料。")
     (define-transition "齐套投料开工" "accepted" "running" "末批投料并开工" "扫描最后一批，确认数量后整套投料。")
     (define-transition "已投料续作" "accepted" "running" "不重复投料开工" "确认返工或恢复批次已完成本工序投料。")))
 ("material/scan-start-v2" (supersedes "material/scan-start-v1")
   ;; Existing fields and operation names remain stable for local panels.
   ;; A WIP label and its observed count are not the source reel and count.
   (define-rule "扫码条件满足" "all" (test "frozen" "=" "false") (test "verified" "=" "true")
     (test "pendingSlots" "=" "0"))
   (define-rule "还有其他批次" "all" (test "pendingScans" ">" "1"))
   (define-rule "最后一个批次" "all" (test "pendingScans" "=" "1"))
   (define-rule "本工序无需再投" "all" (test "pendingScans" "=" "0"))
   (define-operation "核对来源批" 2
     (input "lot" "来源批号" "barcode") (input "amount" "本批数量" "positive") (input "receipt" "扫码凭据" "text")
     (input "wip" "在制条码" "barcode") (input "pieces" "在制实点件数" "positive") (input "witness" "点数凭据" "text")
     (require-rule "扫码条件满足") (require-rule "还有其他批次")
     (transaction (effect "check-wip" (argument "input" "wip") (argument "input" "pieces") (argument "input" "witness"))
       (effect "scan-material" (argument "input" "lot") (argument "input" "amount") (argument "input" "receipt")))
     (emit "在制及来源已核对"))
   (define-operation "齐套投料开工" 2
     (input "lot" "来源批号" "barcode") (input "amount" "本批数量" "positive") (input "receipt" "扫码凭据" "text")
     (input "wip" "在制条码" "barcode") (input "pieces" "在制实点件数" "positive") (input "witness" "点数凭据" "text")
     (require-rule "扫码条件满足") (require-rule "最后一个批次")
     (transaction (effect "check-wip" (argument "input" "wip") (argument "input" "pieces") (argument "input" "witness"))
       (effect "scan-material" (argument "input" "lot") (argument "input" "amount") (argument "input" "receipt"))
       (effect "begin-work")) (emit "核对在制后投料完成"))
   (define-operation "已投料续作" 2
     (input "wip" "在制条码" "barcode") (input "pieces" "在制实点件数" "positive") (input "witness" "点数凭据" "text")
     (require-rule "扫码条件满足") (require-rule "本工序无需再投")
     (transaction (effect "check-wip" (argument "input" "wip") (argument "input" "pieces") (argument "input" "witness"))
       (effect "begin-work")) (emit "核对在制后续作"))
   (define-application "齐套投料台" "operator+edge"
     (define-transition "核对来源批" "accepted" "accepted" "逐批核对" "核对在制条码和件数，再逐批核料。")
     (define-transition "齐套投料开工" "accepted" "running" "核对在制并投料" "核实在制条码与件数，核对末批来源。")
     (define-transition "已投料续作" "accepted" "running" "原批续作" "点数并核对原在制身份，不重复投料。")))
 ("production/handoff-v1"
   (define-rule "允许出站点交" "all" (test "frozen" "=" "false") (test "pendingManual" "=" "0"))
   (define-operation "出站点交" 1
     (input "wip" "在制条码" "barcode") (input "pieces" "实交件数" "positive") (input "receipt" "交出凭据" "text")
     (require-rule "允许出站点交")
     (transaction (effect "check-output" (argument "input" "wip") (argument "input" "pieces") (argument "input" "receipt"))
       (effect "finish-work")) (emit "已交出待接收"))
   (define-application "工序点交台" "operator"
     (define-transition "出站点交" "running" "retired" "点交并完工" "扫描交出在制，点清整批，交由调度员独立复核。")))
 ("quality/diversion-v1"
   (define-rule "允许分流核实" "all" (test "frozen" "=" "false"))
   (define-operation "确认在制开工" 1
     (input "wip" "在制条码" "barcode") (input "pieces" "在制实点件数" "positive") (input "receipt" "点数凭据" "text")
     (require-rule "允许分流核实")
     (transaction (effect "check-wip" (argument "input" "wip") (argument "input" "pieces") (argument "input" "receipt"))
       (effect "begin-work")) (emit "在制已确认开工"))
   (define-operation "异常转复核" 1
     (input "cause" "异常现象" "text") (input "receipt" "异常凭据" "text")
     (require-rule "允许分流核实")
     (transaction (effect "divert" (argument "input" "cause") (argument "input" "receipt"))) (emit "在制转线外复核"))
   (define-application "开工分流台" "operator"
     (define-transition "确认在制开工" "accepted" "running" "核对开工" "核对在制标签和数量，无异常才可开工。")
     (define-transition "异常转复核" "accepted" "retired" "暂停并转复核" "发现异常时登记凭据，等待独立复核，不得投料开工。")))
 ("material/manual-dose-v1"
   (define-rule "存在待实耗来源" "all" (test "pendingManual" ">" "0") (test "frozen" "=" "false"))
   (define-rule "手工实耗已结清" "all" (test "pendingManual" "=" "0") (test "frozen" "=" "false"))
   (define-operation "分次实耗" 1
     (input "lot" "实耗批号" "barcode") (input "amount" "本次实耗量" "positive") (input "receipt" "计量凭据" "text")
     (require-rule "存在待实耗来源")
     (transaction (effect "consume-input" (argument "input" "lot") (argument "input" "amount") (argument "input" "receipt")))
     (emit "本次用量已登记"))
   (define-operation "核清完工" 1 (require-rule "手工实耗已结清") (transaction (effect "finish-work")) (emit "实耗核清完工"))
   (define-application "分次实耗台" "operator"
     (define-transition "分次实耗" "running" "running" "登记实耗" "扫描实际使用的料批，只登记本次用量。")
     (define-transition "核清完工" "running" "retired" "实耗核清，报工" "复核用量及单件记录，确认工序完成。")))
 ;; Earlier imports retain their exact forms. Only the v2 stations below
 ;; have continuation transitions and are approved for new standard pins.
 ("production/identity-v1" (import-only)
   (define-rule "允许作业" "all" (test "frozen" "=" "false") (test "qty" "=" "1"))
   (define-operation "绑定单件并开工" 1
     (input "uid" "单件条码" "barcode") (input "ref" "扫码凭据" "text")
     (require-rule "允许作业")
     (transaction (effect "bind-unit" (argument "input" "uid") (argument "input" "ref"))
                  (effect "begin-work"))
     (emit "单件开工完成"))
   (define-application "单件开工台" "operator"
     (define-transition "绑定单件并开工" "accepted" "running" "扫码开工" "扫描在制单件条码并核对工单。")))
 ("electronics/feeder-v1" (import-only)
   (define-rule "已接单且未隔离" "all" (test "state" "=" "accepted") (test "frozen" "=" "false"))
   (define-rule "允许上料" "all" (use-rule "已接单且未隔离") (test "identified" "=" "true")
     (test "pendingSlots" "=" "1") (test "verified" "=" "true"))
   (define-operation "上料" 1
     (input "slot" "安装位" "positive") (input "station" "站位条码" "barcode")
     (input "source" "物料来源批号" "barcode") (input "component" "实物条码" "barcode")
     (input "proof" "上料凭据" "text")
     (require-rule "允许上料")
     (transaction
       (effect "fit-input" (argument "input" "slot") (argument "input" "station")
         (argument "input" "source") (argument "input" "component") (argument "input" "proof"))
       (effect "begin-work"))
     (emit "物料上料完成"))
   (define-application "上料工位" "operator+edge"
     (define-transition "上料" "accepted" "running" "核验上料并开工" "核对设备程序后，按站位扫描来源批号和实物条码。")))
 ("production/identity-v2"
   (define-rule "允许作业" "all" (test "frozen" "=" "false") (test "qty" "=" "1"))
   (define-operation "绑定单件并开工" 1
     (input "uid" "单件条码" "barcode") (input "ref" "扫码凭据" "text")
     (require-rule "允许作业")
     (transaction (effect "bind-unit" (argument "input" "uid") (argument "input" "ref"))
                  (effect "begin-work"))
     (emit "单件开工完成"))
   (define-rule "尚未登记单件" "all" (test "identified" "=" "false"))
   (define-rule "已有单件身份" "all" (test "identified" "=" "true"))
   (define-operation "原件续作" 1 (require-rule "允许作业") (require-rule "已有单件身份")
     (transaction (effect "begin-work")) (emit "沿用原单件身份"))
   (define-application "单件开工台" "operator"
     (define-transition "绑定单件并开工" "accepted" "running" "扫码开工" "扫描在制单件条码并核对工单。" (guard "尚未登记单件"))
     (define-transition "原件续作" "accepted" "running" "原件续作" "确认本次派工沿用原单件，不重新赋号。")))
 ("electronics/feeder-v2"
   (define-rule "已接单且未隔离" "all" (test "state" "=" "accepted") (test "frozen" "=" "false"))
   (define-rule "允许上料" "all" (use-rule "已接单且未隔离") (test "identified" "=" "true")
     (test "pendingSlots" "=" "1") (test "verified" "=" "true"))
   (define-operation "上料" 1
     (input "slot" "安装位" "positive") (input "station" "站位条码" "barcode")
     (input "source" "物料来源批号" "barcode") (input "component" "实物条码" "barcode")
     (input "proof" "上料凭据" "text")
     (require-rule "允许上料")
     (transaction
       (effect "fit-input" (argument "input" "slot") (argument "input" "station")
         (argument "input" "source") (argument "input" "component") (argument "input" "proof"))
       (effect "begin-work"))
     (emit "物料上料完成"))
   (define-rule "安装位已核清" "all" (use-rule "已接单且未隔离") (test "identified" "=" "true")
     (test "pendingSlots" "=" "0") (test "verified" "=" "true"))
   (define-operation "原装配续作" 1 (require-rule "安装位已核清")
     (transaction (effect "begin-work")) (emit "沿用原装配"))
   (define-application "上料工位" "operator+edge"
     (define-transition "上料" "accepted" "running" "核验上料并开工" "核对设备程序后，按站位扫描来源批号和实物条码。")
     (define-transition "原装配续作" "accepted" "running" "沿用原装配开工" "核对程序与原装配，不重复上料。"))))
