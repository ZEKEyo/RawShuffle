// RawShuffleSwizzle.h — Safe Pure-ObjC Runtime Swizzler (No CydiaSubstrate / ElleKit Required)
#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#import "RawShuffleCore.h"

NS_ASSUME_NONNULL_BEGIN

// Safely swizzle an instance method returning an NSArray (type encoding "@@:" = id self, SEL _cmd)
static inline BOOL rs_swizzle_array_getter(Class cls, SEL sel, NSArray *(^transform)(id target, NSArray *origArray)) {
    Method m = class_getInstanceMethod(cls, sel);
    if (!m) return NO;
    const char *enc = method_getTypeEncoding(m);
    // Strict ABI check: must return object '@' and take exactly 2 args (self '@', _cmd ':')
    if (!enc || enc[0] != '@' || method_getNumberOfArguments(m) != 2) return NO;

    IMP origImp = method_getImplementation(m);
    typedef id (*OrigFn)(id, SEL);
    OrigFn origFn = (OrigFn)origImp;

    IMP newImp = imp_implementationWithBlock(^id(id _self) {
        id result = origFn(_self, sel);
        if ([result isKindOfClass:[NSArray class]]) {
            return transform(_self, (NSArray *)result);
        }
        return result;
    });
    method_setImplementation(m, newImp);
    return YES;
}

// Safely swizzle a 1-arg array-to-array method (e.g. shuffleTracks:(NSArray *)tracks, encoding "@@:@")
static inline BOOL rs_swizzle_array_transformer(Class cls, SEL sel, NSArray *(^transform)(id target, NSArray *inputArray, NSArray *origOutput)) {
    Method m = class_getInstanceMethod(cls, sel);
    if (!m) return NO;
    const char *enc = method_getTypeEncoding(m);
    if (!enc || enc[0] != '@' || method_getNumberOfArguments(m) != 3) return NO;
    char argType[16] = {0};
    method_getArgumentType(m, 2, argType, sizeof(argType));
    if (argType[0] != '@') return NO;

    IMP origImp = method_getImplementation(m);
    typedef id (*OrigFn)(id, SEL, id);
    OrigFn origFn = (OrigFn)origImp;

    IMP newImp = imp_implementationWithBlock(^id(id _self, id arg) {
        id outVal = origFn(_self, sel, arg);
        if ([arg isKindOfClass:[NSArray class]] && [outVal isKindOfClass:[NSArray class]]) {
            return transform(_self, (NSArray *)arg, (NSArray *)outVal);
        }
        return outVal;
    });
    method_setImplementation(m, newImp);
    return YES;
}

// Discover runtime ObjC classes matching any prefix/substring and capture matching shuffle/queue selectors
static inline NSArray<NSString *> *rs_scan_classes_for_diagnostics(NSArray<NSString *> *classKeywords,
                                                                   NSArray<NSString *> *selectorKeywords,
                                                                   NSUInteger maxEntries) {
    NSMutableArray<NSString *> *out = [NSMutableArray array];
    unsigned int numClasses = 0;
    Class *classes = objc_copyClassList(&numClasses);
    if (!classes) return out;

    for (unsigned int i = 0; i < numClasses && out.count < maxEntries; i++) {
        Class cls = classes[i];
        const char *cname = class_getName(cls);
        if (!cname) continue;
        NSString *className = [NSString stringWithUTF8String:cname];
        BOOL classMatched = NO;
        for (NSString *kw in classKeywords) {
            if ([className rangeOfString:kw options:NSCaseInsensitiveSearch].location != NSNotFound) {
                classMatched = YES;
                break;
            }
        }
        if (!classMatched) continue;

        unsigned int mCount = 0;
        Method *methods = class_copyMethodList(cls, &mCount);
        if (!methods) continue;

        NSMutableArray<NSString *> *matchedSels = [NSMutableArray array];
        for (unsigned int j = 0; j < mCount; j++) {
            const char *sname = sel_getName(method_getName(methods[j]));
            if (!sname) continue;
            NSString *selStr = [NSString stringWithUTF8String:sname];
            for (NSString *skw in selectorKeywords) {
                if ([selStr rangeOfString:skw options:NSCaseInsensitiveSearch].location != NSNotFound) {
                    const char *enc = method_getTypeEncoding(methods[j]) ?: "?";
                    [matchedSels addObject:[NSString stringWithFormat:@"%@ [%s]", selStr, enc]];
                    break;
                }
            }
        }
        free(methods);

        if (matchedSels.count > 0) {
            NSArray *trimmed = matchedSels.count > 12 ? [matchedSels subarrayWithRange:NSMakeRange(0, 12)] : matchedSels;
            [out addObject:[NSString stringWithFormat:@"%@: %@", className, [trimmed componentsJoinedByString:@", "]]];
        }
    }

    free(classes);
    return out;
}

NS_ASSUME_NONNULL_END
