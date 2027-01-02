-- Hand model of the flat Unset | value representation at
-- https://github.com/propensive/soundness/blob/0.88.0/lib/vacuous/src/optional/vacuous_optional.scala#L45-L62
-- Lean's none models the one Unset marker, some represents a distinct payload.
inductive Edit (α : Type) where
  | keep
  | clear
  | set (value : α)

def flattenEdit {α : Type} : Edit α → Option α
  | .keep | .clear => none
  | .set x => some x

def applyEdit {α : Type} (old : α) : Edit α → Option α
  | .keep => some old
  | .clear => none
  | .set x => some x

-- The decoder may be chosen separately for every old value.
theorem optional_no_decoder {α : Type} (old : α) (decode : Option α → Option α) :
    ¬ (∀ edit, decode (flattenEdit edit) = applyEdit old edit) := by
  intro correct
  have keep : decode none = some old := correct .keep
  have clear : decode none = none := correct .clear
  have impossible : some old = none := keep.symm.trans clear
  cases impossible

#print axioms optional_no_decoder
