;; 与 plant.scm 配套。10000 ms 同一批派出 B 的 bore（5）和 A 的 inspect（6）。
;; 14000 ms 先确认 B 加工完成，让 B 排队等 QA，然后让 A 失败并立即重试。
;; 对照时把 b-ready 整行移到 a-retry 之后，三个时间戳保持不变。
(scenario
  (at 0     "a-in"    (release "A" "shaft"))
  (at 0     "b-in"    (release "B" "sleeve"))
  (at 14000 "b-ready" (complete "B" 5))
  (at 14000 "a-fail"  (fail "A" 6 "尺寸超差"))
  (at 14000 "a-retry" (retry "A"))
)
