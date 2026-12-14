; z3 tests/timeline.smt2   Each named counterexample should be unsat. No assumption carries over to the next check.
; Times here are finite, already computed JS values. Only their ordering matters.
; Array lengths are in [0, 2^32-1], so >>> 1 on a nonnegative difference is div by 2.
(set-logic ALL)

; For a nondecreasing list, k is the number of elements <= time. Thus the comparison
; at mid succeeds exactly when mid < k. Prove the loop invariant by induction.
(declare-const n Int)
(declare-const k Int)
(declare-const lo Int)
(declare-const hi Int)
(define-fun inv ((a Int) (b Int)) Bool (<= 0 a k b n 4294967295))
(define-fun mid () Int (+ lo (div (- hi lo) 2)))
(define-fun l () Int (ite (< mid k) (+ mid 1) lo))
(define-fun h () Int (ite (< mid k) hi mid))
(define-fun badInitialBounds () Bool (and (<= 0 k n 4294967295) (not (inv 0 n))))
(check-sat-assuming (badInitialBounds))
; Every read is in bounds, the cut stays in the interval, and its width strictly decreases.
(define-fun badSearchStep () Bool
  (and (inv lo hi) (< lo hi)
       (not (and (<= lo mid) (< mid hi) (inv l h) (< (- h l) (- hi lo))))))
(check-sat-assuming (badSearchStep))
(define-fun badStoppingPoint () Bool (and (inv lo hi) (not (< lo hi)) (not (= lo k))))
(check-sat-assuming (badStoppingPoint))

; Prefix maximum: for one element its maximum is that element. Appending one
; value preserves monotonicity and the predicate "all entries so far <= t".
(declare-const t Real)
(declare-const m Real)
(declare-const x Real)
(define-fun latest () Real (ite (< m x) x m))
(define-fun badPrefix () Bool (not (and (>= latest m) (= (<= latest t) (and (<= m t) (<= x t))))))
(check-sat-assuming (badPrefix))
; Thus the first future prefix is the first future row, even if the starts go backwards.
; For ends we may skip that whole completed prefix. Scanning stops at the first
; future start: with ordered starts, no later event can be active.
(declare-const start Real)
(declare-const end Real)
(declare-const firstFuture Real)
(define-fun skippedActiveEvent () Bool
  (and (and (<= start t) (< t end))
       (or (and (<= end m) (<= m t)) (and (> firstFuture t) (>= start firstFuture)))))
(check-sat-assuming (skippedActiveEvent))

; Prepending x preserves suffix minima. The first wholly future suffix
; starts just after the last reached row, without assuming rows are sorted.
(define-fun earliest () Real (ite (< m x) m x))
(define-fun badSuffix () Bool (not (and (<= earliest m) (= (> earliest t) (and (> m t) (> x t))))))
(check-sat-assuming (badSuffix))

; The cursor for successive gaps advances while a line precedes the gap's end threshold.
; It cannot skip a candidate for the next threshold. The thresholds are nondecreasing.
(declare-const earlier Real)
(declare-const later Real)
(define-fun missedGap () Bool (and (< start earlier) (<= earlier later) (>= start later)))
(check-sat-assuming (missedGap))

; lineSingers compares maxima computed on line ends. Neither a skipped prefix
; nor the ordered suffix beyond the part can have positive intersection.
(declare-const partStart Real)
(declare-const partEnd Real)
(define-fun skippedSinger () Bool
  (and (or (and (<= end m) (<= m partStart)) (>= start partEnd))
       (> (ite (< end partEnd) end partEnd) (ite (> start partStart) start partStart))))
(check-sat-assuming (skippedSinger))

; Induction for an earlier candidate x and the best overlap m >= 0 so far.
; A new candidate t must beat both. Ties must retain the prior winner.
(define-fun best () Real (ite (> t m) t m))
(define-fun lostWinner () Bool
  (and (and (>= m 0) (<= x m))
       (not (and (>= best 0) (>= best x) (>= best t) (=> (<= t m) (= best m))))))
(check-sat-assuming (lostWinner))

; x here is the already rounded JS result remaining / step - 1e-6. The new countdown
; agrees with ceil on every valid old output and has range {1,2} for every finite x.
(define-fun old () Int (- (to_int (- x))))
(define-fun shown () Int (ite (> x 1) 2 1))
(define-fun badCountdown () Bool (not (and (<= 1 shown 2) (=> (<= 1 old 2) (= shown old)))))
(check-sat-assuming (badCountdown))

; A source row is identified by its previous index, not its URL. After the
; disjoint unchanged rows and URL queues are reserved, each replacement skips
; used indices. Even when two ranges overlap, no allocation can undo a claim.
(declare-const used (Array Int Bool))
(declare-const oldIndex Int)
(declare-const previouslyClaimed Int)
(define-fun claimed () (Array Int Bool) (store used oldIndex true))
(define-fun claimedTwice () Bool
  (and (select used previouslyClaimed) (not (select used oldIndex))
       (or (= previouslyClaimed oldIndex) (not (select claimed previouslyClaimed)) (not (select claimed oldIndex)))))
(check-sat-assuming (claimedTwice))

; sheetBox, for a visible player with finite, already measured edges. If
; neither side has 240px, the sheet must fit below it. A rejected sheet has
; less than 160px after padding. Otherwise at least one axis separates them.
(declare-const w Real)
(declare-const height Real)
(declare-const left Real)
(declare-const right Real)
(declare-const bottom Real)
(define-fun room () Real (- w right))
(define-fun below () Bool (and (< left 240) (< room 240)))
(define-fun boxL () Real (ite (and (not below) (>= room left)) (+ right 8) 0))
(define-fun boxR () Real (ite (and (not below) (< room left)) (- left 8) w))
(define-fun boxH () Int (to_int (ite below (- height bottom 8) (- height 48))))
(define-fun obstructedSheet () Bool
  (and (and (> w 0) (> height 0) (< left right) (> right 0) (< left w) (> bottom 0))
       (>= boxH 160)
       (not (and (<= 0 boxL) (< boxL boxR) (<= boxR w)
                 (or (>= boxL (+ right 8)) (<= boxR (- left 8)) (>= (- height boxH) (+ bottom 8)))))))
(check-sat-assuming (obstructedSheet))

; cueInks: a character in word i lights iff it lies before the end of the active word.
; Boundaries may repeat for empty words. Before playback the active index is -1.
(declare-fun edge (Int) Int)
(declare-const i Int)
(declare-const character Int)
(declare-const active Int)
(define-fun wrongCueCharacter () Bool
  (and (forall ((a Int) (b Int)) (=> (<= a b) (<= (edge a) (edge b))))
       (and (= (edge 0) 0) (<= 0 i) (<= (- 1) active)
             (<= (edge i) character) (< character (edge (+ i 1))))
       (not (= (<= i active) (< character (edge (+ active 1)))))))
(check-sat-assuming (wrongCueCharacter))

; wordClock uses firstAfter on cumulative integer counts, including repeated ends.
(define-fun wrongWordBoundary () Bool
  (exists ((stop Int) (target Int))
    (not (= (> stop (- target 1)) (>= stop target)))))
(check-sat-assuming (wrongWordBoundary))

; sungEnd: no possible speed estimate can clip a final word at or below the floor.
(define-fun clippedEnding () Bool
  (exists ((duration Real) (floorTime Real) (held Real))
    (let ((cap (ite (> held floorTime) held floorTime)))
      (and (<= 0 duration floorTime) (not (= duration (ite (< duration cap) duration cap)))))))
(check-sat-assuming (clippedEnding))

; A finished word cannot be skipped until its start, even when its supplied end is earlier.
(declare-const timed Bool)
(define-fun finish () Real (ite (and timed (> end start)) end start))
(define-fun skippedWord () Bool (not (= (<= finish t) (and (<= start t) (or (not timed) (<= end t))))))
(check-sat-assuming (skippedWord))

; The smaller lit width is earlier, independent of playback direction. For a positive
; feather use normalized distances. x is measured at the last full character.
; Quantizing to 1/50 preserves both the full prefix and the untouched suffix.
(define-fun ink ((d Real)) Int (ite (<= d 0) 0 (ite (>= d 1) 50 (to_int (+ (* 50 d) (/ 1 2))))))
(define-fun missedRepaint () Bool
  (and (<= earlier later)
       (or (and (<= later 0) (distinct (ink earlier) (ink later)))
                   (and (<= x earlier) (= (ink x) 50) (distinct (ink earlier) (ink later))))))
(check-sat-assuming (missedRepaint))
