// RawShuffleHUD.h — Draggable Floating Pill + Settings, Quick-Jump & Runtime Diagnostics Sheet
#import <UIKit/UIKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#import "RawShuffleCore.h"

NS_ASSUME_NONNULL_BEGIN

@interface RawShuffleHUD : NSObject
@property (nonatomic, copy) NSString *appTag;
@property (nonatomic, copy, nullable) NSString *(^diagnosticsBuilder)(void);
@property (nonatomic, copy, nullable) NSString *(^statusLineBuilder)(void);
@property (nonatomic, copy, nullable) BOOL (^onJumpNext)(void);
@property (nonatomic, copy, nullable) BOOL (^onJumpPrev)(void);
@property (nonatomic, strong, nullable) UIButton *pillButton;
+ (instancetype)shared;
- (void)installWithAppTag:(NSString *)tag diagnosticsBuilder:(NSString *(^)(void))builder;
- (void)refreshAppearance;
- (void)presentSettingsSheet;
@end

@implementation RawShuffleHUD

+ (instancetype)shared {
    static RawShuffleHUD *hud = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        hud = [[self alloc] init];
    });
    return hud;
}

- (UIWindow * _Nullable)activeKeyWindow {
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (scene.activationState != UISceneActivationStateForegroundActive) continue;
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        UIWindowScene *ws = (UIWindowScene *)scene;
        for (UIWindow *w in ws.windows) {
            if (w.isKeyWindow && !w.hidden) return w;
        }
        if (ws.windows.firstObject) return ws.windows.firstObject;
    }
    return nil;
}

- (UIViewController * _Nullable)topViewController {
    UIViewController *vc = [self activeKeyWindow].rootViewController;
    while (vc.presentedViewController) {
        vc = vc.presentedViewController;
    }
    return vc;
}

- (void)installWithAppTag:(NSString *)tag diagnosticsBuilder:(NSString *(^)(void))builder {
    self.appTag = tag;
    self.diagnosticsBuilder = builder;

    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.2 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        [self attachPillIfNeeded];
    });

    [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidBecomeActiveNotification
                                                      object:nil
                                                       queue:[NSOperationQueue mainQueue]
                                                  usingBlock:^(__unused NSNotification *note) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.6 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [self attachPillIfNeeded];
        });
    }];
}

- (void)attachPillIfNeeded {
    UIWindow *win = [self activeKeyWindow];
    if (!win) return;

    if (!self.pillButton) {
        UIButton *btn = [UIButton buttonWithType:UIButtonTypeCustom];
        btn.layer.cornerRadius = 17.0;
        btn.layer.borderWidth = 1.2;
        btn.layer.shadowColor = UIColor.blackColor.CGColor;
        btn.layer.shadowOpacity = 0.45;
        btn.layer.shadowRadius = 8.0;
        btn.layer.shadowOffset = CGSizeMake(0, 3);
        btn.titleLabel.font = [UIFont systemFontOfSize:12.0 weight:UIFontWeightSemibold];
        if (@available(iOS 15.0, *)) {
            UIButtonConfiguration *cfg = [UIButtonConfiguration plainButtonConfiguration];
            cfg.contentInsets = NSDirectionalEdgeInsetsMake(6, 12, 6, 12);
            btn.configuration = cfg;
        }
        [btn addTarget:self action:@selector(handlePillTap) forControlEvents:UIControlEventTouchUpInside];

        UIPanGestureRecognizer *pan = [[UIPanGestureRecognizer alloc] initWithTarget:self action:@selector(handlePan:)];
        [btn addGestureRecognizer:pan];

        UILongPressGestureRecognizer *lp = [[UILongPressGestureRecognizer alloc] initWithTarget:self action:@selector(handleLongPress:)];
        lp.minimumPressDuration = 0.5;
        [btn addGestureRecognizer:lp];

        self.pillButton = btn;
    }

    if (self.pillButton.superview != win) {
        [win addSubview:self.pillButton];
        CGFloat x = win.bounds.size.width - 142.0;
        CGFloat y = win.safeAreaInsets.top + 62.0;
        self.pillButton.frame = CGRectMake(MAX(12.0, x), MAX(54.0, y), 130.0, 34.0);
    }

    [self refreshAppearance];
    [win bringSubviewToFront:self.pillButton];
}

- (void)refreshAppearance {
    if (!self.pillButton) return;
    RawShuffleSettings *s = [RawShuffleSettings shared];
    self.pillButton.hidden = !s.showFloatingPill;
    UIColor *fgColor = s.enabled
        ? [UIColor colorWithRed:167/255.0 green:243/255.0 blue:208/255.0 alpha:1.0]
        : [UIColor colorWithWhite:0.9 alpha:1.0];
    NSString *titleText = s.enabled ? @"✓ RawShuffle" : @"○ RawShuffle";
    if (s.enabled && self.statusLineBuilder) {
        NSString *badge = self.statusLineBuilder();
        if (badge.length > 0) {
            titleText = [NSString stringWithFormat:@"✓ %@", badge];
        }
    }
    UIFont *pillFont = [UIFont systemFontOfSize:12.0 weight:UIFontWeightSemibold];
    NSDictionary *attrs = @{
        NSFontAttributeName: pillFont,
        NSForegroundColorAttributeName: fgColor
    };
    if (@available(iOS 15.0, *)) {
        UIButtonConfiguration *cfg = self.pillButton.configuration ?: [UIButtonConfiguration plainButtonConfiguration];
        cfg.contentInsets = NSDirectionalEdgeInsetsMake(6, 12, 6, 12);
        cfg.titleLineBreakMode = NSLineBreakByClipping;
        cfg.attributedTitle = [[NSAttributedString alloc] initWithString:titleText attributes:attrs];
        self.pillButton.configuration = cfg;
        [self.pillButton setNeedsUpdateConfiguration];
        [self.pillButton updateConfiguration];
    } else {
        [self.pillButton setTitle:titleText forState:UIControlStateNormal];
        [self.pillButton setTitleColor:fgColor forState:UIControlStateNormal];
    }
    if (s.enabled) {
        self.pillButton.backgroundColor = [UIColor colorWithRed:6/255.0 green:46/255.0 blue:32/255.0 alpha:0.92];
        self.pillButton.layer.borderColor = [UIColor colorWithRed:16/255.0 green:185/255.0 blue:129/255.0 alpha:0.85].CGColor;
    } else {
        self.pillButton.backgroundColor = [UIColor colorWithRed:15/255.0 green:23/255.0 blue:42/255.0 alpha:0.88];
        self.pillButton.layer.borderColor = [UIColor colorWithWhite:1.0 alpha:0.25].CGColor;
    }
    CGFloat textWidth = ceil([titleText sizeWithAttributes:attrs].width);
    CGSize fitSize = [self.pillButton sizeThatFits:CGSizeMake(320.0, 34.0)];
    CGRect f = self.pillButton.frame;
    f.size.height = 34.0;
    f.size.width = MAX(118.0, MAX(fitSize.width + 8.0, textWidth + 32.0));
    if (self.pillButton.superview) {
        CGFloat maxX = MAX(8.0, self.pillButton.superview.bounds.size.width - f.size.width - 8.0);
        if (f.origin.x > maxX) f.origin.x = maxX;
    }
    self.pillButton.frame = f;
}

- (void)handlePan:(UIPanGestureRecognizer *)pan {
    UIView *v = pan.view;
    UIView *sup = v.superview;
    if (!v || !sup) return;
    CGPoint delta = [pan translationInView:sup];
    CGPoint c = CGPointMake(v.center.x + delta.x, v.center.y + delta.y);
    CGFloat halfW = v.bounds.size.width * 0.5 + 8.0;
    CGFloat halfH = v.bounds.size.height * 0.5 + 8.0;
    c.x = MIN(MAX(halfW, c.x), sup.bounds.size.width - halfW);
    c.y = MIN(MAX(sup.safeAreaInsets.top + halfH, c.y), sup.bounds.size.height - sup.safeAreaInsets.bottom - halfH);
    v.center = c;
    [pan setTranslation:CGPointMake(0.0, 0.0) inView:sup];
}

- (void)handlePillTap {
    [self presentSettingsSheet];
}

- (void)handleLongPress:(UILongPressGestureRecognizer *)lp {
    if (lp.state != UIGestureRecognizerStateBegan) return;
    RawShuffleSettings *s = [RawShuffleSettings shared];
    s.enabled = !s.enabled;
    [self refreshAppearance];
}

- (void)presentSettingsSheet {
    UIViewController *top = [self topViewController];
    if (!top) return;

    RawShuffleSettings *s = [RawShuffleSettings shared];
    NSString *appVer = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"?";
    NSString *extraStatus = self.statusLineBuilder ? self.statusLineBuilder() : @"";
    NSString *msg = [NSString stringWithFormat:@"%@ v%@ · Hardware CSPRNG (SecRandomCopyBytes)%@\nHooks active: %lu · Random jumps/shuffles: %lu",
                     self.appTag ?: @"RawShuffle",
                     appVer,
                     extraStatus.length ? [NSString stringWithFormat:@"\nPlaylist: %@", extraStatus] : @"",
                     (unsigned long)s.hookLog.count,
                     (unsigned long)s.shuffleCount];

    UIAlertController *sheet = [UIAlertController alertControllerWithTitle:@"RawShuffle (LiveContainer Dylib)"
                                                                   message:msg
                                                            preferredStyle:UIAlertControllerStyleActionSheet];

    if (self.onJumpNext && s.enabled) {
        [sheet addAction:[UIAlertAction actionWithTitle:@"⏭ Jump to Random Song (Keep Order)"
                                                  style:UIAlertActionStyleDefault
                                                handler:^(__unused UIAlertAction *a) {
            self.onJumpNext();
        }]];
    }

    if (self.onJumpPrev && s.enabled) {
        [sheet addAction:[UIAlertAction actionWithTitle:@"⏮ Previous Shuffled Song"
                                                  style:UIAlertActionStyleDefault
                                                handler:^(__unused UIAlertAction *a) {
            self.onJumpPrev();
        }]];
    }

    [sheet addAction:[UIAlertAction actionWithTitle:(s.enabled ? @"Disable RawShuffle (Currently ON)" : @"Enable RawShuffle (Currently OFF)")
                                              style:UIAlertActionStyleDefault
                                            handler:^(__unused UIAlertAction *a) {
        s.enabled = !s.enabled;
        [self refreshAppearance];
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:(s.reduceRepeats ? @"Reduce Session Repeats: ON" : @"Reduce Session Repeats: OFF")
                                              style:UIAlertActionStyleDefault
                                            handler:^(__unused UIAlertAction *a) {
        s.reduceRepeats = !s.reduceRepeats;
    }]];

    if ([self.appTag isEqualToString:@"Spotify"]) {
        [sheet addAction:[UIAlertAction actionWithTitle:(s.blockSmartShuffle ? @"Block Smart Shuffle: ON" : @"Block Smart Shuffle: OFF")
                                                  style:UIAlertActionStyleDefault
                                                handler:^(__unused UIAlertAction *a) {
            s.blockSmartShuffle = !s.blockSmartShuffle;
        }]];
    }

    [sheet addAction:[UIAlertAction actionWithTitle:@"Reset Session Play History"
                                              style:UIAlertActionStyleDefault
                                            handler:^(__unused UIAlertAction *a) {
        @synchronized(s.sessionPlayCounts) {
            [s.sessionPlayCounts removeAllObjects];
        }
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"Copy Hook & Class Diagnostics"
                                              style:UIAlertActionStyleDefault
                                            handler:^(__unused UIAlertAction *a) {
        NSString *report = self.diagnosticsBuilder ? self.diagnosticsBuilder() : @"No diagnostics available.";
        [UIPasteboard generalPasteboard].string = report;
        UIAlertController *ok = [UIAlertController alertControllerWithTitle:@"Diagnostics Copied"
                                                                    message:@"Runtime class & hook report copied to your clipboard."
                                                             preferredStyle:UIAlertControllerStyleAlert];
        [ok addAction:[UIAlertAction actionWithTitle:@"OK" style:UIAlertActionStyleDefault handler:nil]];
        [top presentViewController:ok animated:YES completion:nil];
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"Hide Floating Pill (Re-appears on Relaunch)"
                                              style:UIAlertActionStyleDestructive
                                            handler:^(__unused UIAlertAction *a) {
        self.pillButton.hidden = YES;
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"Close" style:UIAlertActionStyleCancel handler:nil]];

    if (sheet.popoverPresentationController && self.pillButton) {
        sheet.popoverPresentationController.sourceView = self.pillButton;
        sheet.popoverPresentationController.sourceRect = self.pillButton.bounds;
    }

    [top presentViewController:sheet animated:YES completion:nil];
}

@end

NS_ASSUME_NONNULL_END
