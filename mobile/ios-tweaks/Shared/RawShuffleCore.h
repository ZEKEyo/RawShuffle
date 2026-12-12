// RawShuffleCore.h — Shared iOS Hardware CSPRNG Engine (SecRandomCopyBytes + Rejection Sampling)
// Zero external dependencies (no CydiaSubstrate/ElleKit required for LiveContainer TweakLoader).
#import <Foundation/Foundation.h>
#import <Security/Security.h>
#import <math.h>

NS_ASSUME_NONNULL_BEGIN

static inline uint32_t rs_next_uint32(void) {
    uint32_t val = 0;
    if (SecRandomCopyBytes(kSecRandomDefault, sizeof(val), &val) != errSecSuccess) {
        val = arc4random();
    }
    return val;
}

// Mathematically unbiased integer in [0, maxExclusive) via rejection sampling (zero modulo bias)
static inline NSUInteger rs_random_uint(NSUInteger maxExclusive) {
    if (maxExclusive <= 1) return 0;
    uint32_t bound = (uint32_t)MIN(maxExclusive, (NSUInteger)UINT32_MAX);
    uint32_t limit = (UINT32_MAX - (UINT32_MAX % bound));
    uint32_t r = 0;
    do {
        r = rs_next_uint32();
    } while (r >= limit);
    return (NSUInteger)(r % bound);
}

static inline double rs_random_double(void) {
    uint64_t high = (uint64_t)(rs_next_uint32() >> 5);
    uint64_t low = (uint64_t)(rs_next_uint32() >> 6);
    return (double)((high * 67108864ULL) + low) / 9007199254740992.0;
}

// Fisher-Yates true CSPRNG shuffle of any NSArray (optionally pinning keepFirstObject to index 0)
static inline NSArray *rs_csprng_shuffle_array(NSArray *input, id _Nullable keepFirstObject) {
    if (input.count <= 1) return input;
    NSMutableArray *arr = [input mutableCopy];
    BOOL pinnedFirst = NO;
    if (keepFirstObject) {
        NSUInteger idx = [arr indexOfObject:keepFirstObject];
        if (idx != NSNotFound) {
            [arr removeObjectAtIndex:idx];
            pinnedFirst = YES;
        }
    }
    for (NSUInteger i = arr.count; i > 1; i--) {
        NSUInteger j = rs_random_uint(i);
        if (j != i - 1) {
            [arr exchangeObjectAtIndex:(i - 1) withObjectAtIndex:j];
        }
    }
    if (pinnedFirst && keepFirstObject) {
        [arr insertObject:keepFirstObject atIndex:0];
    }
    return [arr copy];
}

// Weighted anti-repeat Fisher-Yates (0.25^plays exponential decay, matching desktop RawShuffle)
static inline NSArray *rs_weighted_shuffle_array(NSArray *input,
                                                 id _Nullable keepFirstObject,
                                                 NSDictionary<NSString *, NSNumber *> *playCounts,
                                                 NSString *(^keyBlock)(id item)) {
    if (input.count <= 1) return input;
    NSMutableArray *pool = [input mutableCopy];
    BOOL pinnedFirst = NO;
    if (keepFirstObject) {
        NSUInteger idx = [pool indexOfObject:keepFirstObject];
        if (idx != NSNotFound) {
            [pool removeObjectAtIndex:idx];
            pinnedFirst = YES;
        }
    }
    NSMutableArray *result = [NSMutableArray arrayWithCapacity:input.count];
    if (pinnedFirst && keepFirstObject) {
        [result addObject:keepFirstObject];
    }
    while (pool.count > 0) {
        double totalWeight = 0.0;
        NSUInteger n = pool.count;
        double *weights = (double *)calloc(n, sizeof(double));
        if (!weights) {
            [result addObjectsFromArray:rs_csprng_shuffle_array(pool, nil)];
            break;
        }
        for (NSUInteger i = 0; i < n; i++) {
            NSString *k = keyBlock ? keyBlock(pool[i]) : [pool[i] description];
            NSInteger plays = playCounts[k].integerValue;
            double w = pow(0.25, (double)MAX(0, plays));
            weights[i] = w;
            totalWeight += w;
        }
        double threshold = rs_random_double() * totalWeight;
        NSUInteger chosen = n - 1;
        for (NSUInteger i = 0; i < n; i++) {
            threshold -= weights[i];
            if (threshold <= 0.0) {
                chosen = i;
                break;
            }
        }
        free(weights);
        [result addObject:pool[chosen]];
        [pool removeObjectAtIndex:chosen];
    }
    return [result copy];
}

// Build a CSPRNG bijection permutation of [0..count-1], pinning pinnedUnshuffledIndex at shuffled position 0
static inline NSDictionary<NSString *, NSArray<NSNumber *> *> *rs_build_index_permutation(
    NSUInteger count,
    NSUInteger pinnedUnshuffledIndex,
    BOOL reduceRepeats,
    NSArray * _Nullable items,
    NSDictionary<NSString *, NSNumber *> * _Nullable playCounts,
    NSString *(^ _Nullable keyBlock)(id item)
) {
    NSMutableArray<NSNumber *> *indices = [NSMutableArray arrayWithCapacity:count];
    BOOL hasPin = (pinnedUnshuffledIndex < count);
    for (NSUInteger i = 0; i < count; i++) {
        if (hasPin && i == pinnedUnshuffledIndex) continue;
        [indices addObject:@(i)];
    }

    NSArray<NSNumber *> *shuffledRest = nil;
    if (reduceRepeats && items.count == count && playCounts.count > 0) {
        shuffledRest = rs_weighted_shuffle_array(indices, nil, playCounts, ^NSString *(NSNumber *idxNum) {
            NSUInteger idx = idxNum.unsignedIntegerValue;
            id obj = (idx < items.count) ? items[idx] : idxNum;
            return keyBlock ? keyBlock(obj) : [obj description];
        });
    } else {
        shuffledRest = rs_csprng_shuffle_array(indices, nil);
    }

    NSMutableArray<NSNumber *> *s2u = [NSMutableArray arrayWithCapacity:count];
    if (hasPin) {
        [s2u addObject:@(pinnedUnshuffledIndex)];
    }
    [s2u addObjectsFromArray:shuffledRest];

    NSMutableArray<NSNumber *> *u2s = [NSMutableArray arrayWithCapacity:count];
    for (NSUInteger i = 0; i < count; i++) {
        [u2s addObject:@(i)];
    }
    for (NSUInteger sIdx = 0; sIdx < s2u.count; sIdx++) {
        NSUInteger uIdx = s2u[sIdx].unsignedIntegerValue;
        if (uIdx < count) {
            u2s[uIdx] = @(sIdx);
        }
    }

    return @{ @"s2u": [s2u copy], @"u2s": [u2s copy] };
}

@interface RawShuffleSettings : NSObject
@property (nonatomic, assign) BOOL enabled;
@property (nonatomic, assign) BOOL reduceRepeats;
@property (nonatomic, assign) BOOL blockSmartShuffle;
@property (nonatomic, assign) BOOL showFloatingPill;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *sessionPlayCounts;
@property (nonatomic, strong) NSMutableArray<NSString *> *hookLog;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSNumber *> *hookHitCounts;
@property (nonatomic, assign) NSUInteger shuffleCount;
+ (instancetype)shared;
- (void)recordPlayForKey:(NSString *)key;
- (void)logHook:(NSString *)line;
- (void)recordHookHit:(NSString *)hookName;
@end

@implementation RawShuffleSettings
+ (instancetype)shared {
    static RawShuffleSettings *inst = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        inst = [[self alloc] init];
    });
    return inst;
}
- (instancetype)init {
    if ((self = [super init])) {
        NSUserDefaults *ud = [NSUserDefaults standardUserDefaults];
        if ([ud objectForKey:@"RS_Enabled"] == nil) [ud setBool:YES forKey:@"RS_Enabled"];
        if ([ud objectForKey:@"RS_ReduceRepeats"] == nil) [ud setBool:NO forKey:@"RS_ReduceRepeats"];
        if ([ud objectForKey:@"RS_BlockSmartShuffle"] == nil) [ud setBool:YES forKey:@"RS_BlockSmartShuffle"];
        if ([ud objectForKey:@"RS_ShowPill"] == nil) [ud setBool:YES forKey:@"RS_ShowPill"];
        _sessionPlayCounts = [NSMutableDictionary dictionary];
        _hookLog = [NSMutableArray array];
        _hookHitCounts = [NSMutableDictionary dictionary];
    }
    return self;
}
- (BOOL)enabled { return [[NSUserDefaults standardUserDefaults] boolForKey:@"RS_Enabled"]; }
- (void)setEnabled:(BOOL)enabled { [[NSUserDefaults standardUserDefaults] setBool:enabled forKey:@"RS_Enabled"]; }
- (BOOL)reduceRepeats { return [[NSUserDefaults standardUserDefaults] boolForKey:@"RS_ReduceRepeats"]; }
- (void)setReduceRepeats:(BOOL)v { [[NSUserDefaults standardUserDefaults] setBool:v forKey:@"RS_ReduceRepeats"]; }
- (BOOL)blockSmartShuffle { return [[NSUserDefaults standardUserDefaults] boolForKey:@"RS_BlockSmartShuffle"]; }
- (void)setBlockSmartShuffle:(BOOL)v { [[NSUserDefaults standardUserDefaults] setBool:v forKey:@"RS_BlockSmartShuffle"]; }
- (BOOL)showFloatingPill { return [[NSUserDefaults standardUserDefaults] boolForKey:@"RS_ShowPill"]; }
- (void)setShowFloatingPill:(BOOL)v { [[NSUserDefaults standardUserDefaults] setBool:v forKey:@"RS_ShowPill"]; }
- (void)recordPlayForKey:(NSString *)key {
    if (!key.length) return;
    @synchronized(self.sessionPlayCounts) {
        NSInteger cur = self.sessionPlayCounts[key].integerValue;
        self.sessionPlayCounts[key] = @(cur + 1);
    }
}
- (void)logHook:(NSString *)line {
    if (!line.length) return;
    @synchronized(self.hookLog) {
        if (self.hookLog.count < 250) {
            [self.hookLog addObject:line];
        }
    }
    NSLog(@"[RawShuffle] %@", line);
}
- (void)recordHookHit:(NSString *)hookName {
    if (!hookName.length) return;
    @synchronized(self.hookHitCounts) {
        NSInteger cur = self.hookHitCounts[hookName].integerValue;
        self.hookHitCounts[hookName] = @(cur + 1);
    }
}
@end

NS_ASSUME_NONNULL_END
