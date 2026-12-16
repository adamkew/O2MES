;; S03 缺一件轴套禁止总装
(scenario
  (at 0 "order" (order "MO-100" "TA-001" 100 10 172800000))
  (at 0 "split" (split "@B40" 9))
  (at 27000000 "finish-split" (split "@B10" 9)))
