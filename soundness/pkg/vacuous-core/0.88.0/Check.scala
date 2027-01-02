import soundness.*

object Check:
  def main(args: Array[String]): Unit =
    var cases = 0
    var missed = 0
    for input <- -1 to 255; fallback <- 0 to 255 do
      val x: Optional[Int] = if input == -1 then Unset else input
      val f: Int => Int = n => n + 1
      val g: Int => Int = n => n * 2
      val first = x.let(f).lay(fallback)(g)
      val fused = x.lay(fallback)(n => g(f(n)))
      val expected = if input == -1 then fallback else 2 * (input + 1)
      require(first == expected && fused == expected)
      // Deliberately omit f. Only the fallback branch should survive.
      if x.lay(fallback)(g) != expected then missed += 1
      cases += 1
    require(missed == 65536)
    println(s"$cases $missed")
