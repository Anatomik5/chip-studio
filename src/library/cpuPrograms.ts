export const cpuPrograms: { ru: string; en: string; input: number; expected: number; code: string; timer?: boolean; measuresRam?: boolean }[] = [
  { ru: 'Сумма от 1 до N', en: 'Sum 1 to N', input: 5, expected: 15,
    code: `        lw   t0, 0(zero)
        li   a0, 0
        beqz t0, done
loop:   add  a0, a0, t0
        sw   a0, 1024(zero)
        addi t0, t0, -1
        bnez t0, loop
done:   sw   a0, 4(zero)
        sw   a0, 1024(zero)
        ecall` },
  { ru: 'Числа Фибоначчи', en: 'Fibonacci', input: 10, expected: 55,
    code: `        lw   t0, 0(zero)
        li   a0, 0
        li   a1, 1
        beqz t0, done
loop:   add  t1, a0, a1
        mv   a0, a1
        mv   a1, t1
        sw   a0, 1024(zero)
        addi t0, t0, -1
        bnez t0, loop
done:   sw   a0, 4(zero)
        ecall` },
  { ru: 'Бегущий огонь', en: 'LED chase', input: 8, expected: 128,
    code: `        lw   t0, 0(zero)
        li   a0, 1
        beqz t0, done
loop:   sw   a0, 1024(zero)
        addi t0, t0, -1
        beqz t0, done
        slli a0, a0, 1
        j    loop
done:   ecall` },
  { ru: 'Замер цикла таймером', en: 'Time a loop', input: 5, expected: 11, timer: true,
    code: `        lw   t0, 0(zero)
        beqz t0, done
        lw   t1, 1028(zero)
loop:   addi t0, t0, -1
        bnez t0, loop
        lw   t2, 1028(zero)
        sub  a0, t2, t1
done:   sw   a0, 1024(zero)
        ecall` },
  { ru: 'Сколько тактов занимает чтение RAM?', en: 'Measure a RAM read', input: 5, expected: 1, timer: true, measuresRam: true,
    code: `        lw   t1, 1028(zero)
        lw   t0, 0(zero)
        lw   t2, 1028(zero)
        sub  a0, t2, t1
        addi a0, a0, -1
        sw   a0, 1024(zero)
        ecall` },
]
