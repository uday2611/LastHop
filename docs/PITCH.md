# Three-minute demo

**0:00 Problem.** "When you're scammed, the money is gone in minutes. It hops through rented accounts and comes out of a cash machine. Banks freeze the first account, which is already empty, or freeze everyone, including the shopkeeper who sold someone a phone."

**0:25 Play the case.** Press **Start the demo**. "Orange is stolen money on the move. Each glass is a bank account, and its size is how much passes through."

**0:45 The call.** Playback stops at 60 minutes. "The victim has just reported it. LastHop says which five accounts to lock." Press **Why?** on one account. Then open **accounts to leave alone**: "It also tells us who *not* to hold."

**1:20 Lock them.** Type a name and press **Lock 5 accounts**. The glasses turn green, and green marks on the timeline are payments being stopped. **Skip to the result** saves time.

**1:50 Result.** ₹5,12,471 saved, 99% of the money. Press **Show it without LastHop**: ₹3,66,392 would have been cashed out.

**2:10 Does it work?** "That was one good case. Across 226 thefts reported after an hour, we recover 74%. Freezing everyone gets 77%, but hits four times as many innocent accounts."

**2:35 Trust.** Open **History**. "A person approves every hold, and any edited record shows up."

**2:50 Close.** "Stolen money runs downhill. LastHop closes the right valves."

# Questions judges may ask

**Is the data real?** No. It is simulated, because banks cannot publish mule data. Training and test worlds are separate, and the simulator includes innocent accounts that behave like mules.

**Freezing everyone recovers more. Why not do that?** It recovers about 3 points more after an hour and hits 1.34 innocent accounts per case instead of 0.33. It also locks whole balances, where LastHop locks only the stolen part.

**Does it get things wrong?** Yes. Open Case 2: two innocent accounts have ₹17,937 locked. That is why a person approves, and why only the stolen money is held.

**What is the AI?** A gradient-boosted classifier on 16 behaviour signals, recalibrated for accounts that received reported stolen money. A planner then predicts where money goes next and picks the holds.

**What is new here?** Most fraud tools score one payment before it leaves. LastHop acts after the theft, choosing the best set of holds and counting harm to innocent people as a cost.
