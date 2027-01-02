// This imports the optional module directly, without vacuous-core.
import vacuous.{Optional, Unset}

object Check:
  // With the pinned compiler settings, applying Optional twice adds no state.
  val flat = summon[Optional[Optional[Int]] =:= Optional[Int]]

  enum Edit:
    case Keep, Clear
    case Set(value: Int)

  def encode(edit: Edit): Optional[Optional[Int]] = edit match
    case Edit.Keep   => Unset
    case Edit.Clear  => Unset
    case Edit.Set(n) => n

  def applyEdit(old: Int, edit: Edit): Optional[Int] = edit match
    case Edit.Keep   => old
    case Edit.Clear  => Unset
    case Edit.Set(n) => n

  def main(args: Array[String]): Unit =
    var cases = 0
    var missed = 0
    for old <- 0 to 255 do
      val keep = flat(encode(Edit.Keep))
      val clear = flat(encode(Edit.Clear))
      require(keep == clear && keep == Unset)
      require(applyEdit(old, Edit.Keep) != applyEdit(old, Edit.Clear))
      // Deliberately guessing "keep" on Unset must miss every clear.
      val guess: Optional[Int] = if clear == Unset then old else clear
      if guess != applyEdit(old, Edit.Clear) then missed += 1
      cases += 1
      for value <- 0 to 255 do
        require(flat(encode(Edit.Set(value))) == applyEdit(old, Edit.Set(value)))
        cases += 1
    require(missed == 256)
    println(s"$cases $missed")
