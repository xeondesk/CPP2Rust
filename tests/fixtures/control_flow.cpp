int sum_even(int limit) {
    int total = 0;
    for (int i = 0; i < limit; i++) {
        if (i % 2 == 0) {
            total += i;
        }
    }
    return total;
}

int countdown(int n) {
    int steps = 0;
    while (n > 0) {
        n -= 1;
        steps += 1;
    }
    return steps;
}
