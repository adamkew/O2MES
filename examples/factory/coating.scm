;; Powder coating. Two part families can share the same physical oven cycle.
(factory "钣金喷涂" 3
  (place "车间" "shop" "@factory") (place "库" "bin" "车间")
  (shift "全天" 86400000 0 86400000)
  (pool "固化" "machine") (pool "检验" "skill") (pool "包装" "machine")
  (asset "炉1" "固化" "车间" "全天") (asset "检验员" "检验" "车间" "全天")
  (asset "包装机" "包装" "车间" "全天")
  (part "R" "喷粉件" "件" "buy" "库" 10)
  (part "A" "支架" "件" "finish" "库" 3 (need "R" 1))
  (part "B" "面板" "件" "finish" "库" 4 (need "R" 1))
  (stock "RAW-1" "R" 7)
  (recipe "A1" "A"
    (op "固化" "run" 2 10 8 "-" 0 (require "固化") (batch "蓝色180度" 6))
    (op "色差抽检" "inspect" 0 2 3 "-" 0 (require "检验") (optional-step "按来料批抽检") (wip-entry "交班清单"))
    (op "装箱" "pack" 0 1 3 "-" 0 (require "包装")))
  (recipe "B1" "B"
    (op "烘烤" "run" 2 10 8 "-" 0 (require "固化") (batch "蓝色180度" 6))
    (op "包装" "pack" 0 1 4 "-" 0 (require "包装"))))
