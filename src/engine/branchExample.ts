import {seed} from './riscDesign'

export const branchExample={...seed,name:'1 + … + 8',expectedOut:36,program:`LI r1, 8
LI r2, 1
LI r3, 0
loop: ADD r3, r3, r1
SUB r1, r1, r2
BNE r1, r0, loop
OUT r3
HALT`}
