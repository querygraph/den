-- Hand model of the two branches of let and lay at
-- https://github.com/propensive/soundness/blob/0.88.0/lib/vacuous/src/core/vacuous_core.scala#L126-L167
-- Lean's none models Unset. Neither the input nor mapped payload can be Unset.
-- Functions are total and pure. The claim concerns the value returned.
def letValue {α β : Type} (x : Option α) (f : α → β) : Option β :=
  match x with
  | none => none
  | some a => some (f a)

def layValue {α β : Type} (x : Option α) (fallback : β) (f : α → β) : β :=
  match x with
  | none => fallback
  | some a => f a

theorem let_lay_fusion {α β γ : Type} (x : Option α) (fallback : γ)
    (f : α → β) (g : β → γ) :
    layValue (letValue x f) fallback g = layValue x fallback (g ∘ f) := by
  cases x <;> rfl

#print axioms let_lay_fusion
