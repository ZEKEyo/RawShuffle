// RawShuffleHUD.h — Draggable Floating Pill (Status + Quick Search) + Playlist Search Modal + Settings Sheet
#import <UIKit/UIKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#import "RawShuffleCore.h"
#import "RawShuffleUpdater.h"

NS_ASSUME_NONNULL_BEGIN

@interface RawShuffleSearchTrack : NSObject
@property (nonatomic, assign) NSInteger index;
@property (nonatomic, copy) NSString *identifier;
@property (nonatomic, copy) NSString *title;
@property (nonatomic, copy) NSString *subtitle;
@property (nonatomic, copy) NSString *durationText;
@end

@implementation RawShuffleSearchTrack
- (instancetype)init {
    if ((self = [super init])) {
        _identifier = @"";
        _title = @"";
        _subtitle = @"";
        _durationText = @"";
    }
    return self;
}
@end

@interface RawShuffleSearchViewController : UIViewController <UISearchBarDelegate, UITableViewDataSource, UITableViewDelegate>
@property (nonatomic, copy) NSString *appTag;
@property (nonatomic, copy) NSArray<RawShuffleSearchTrack *> *allTracks;
@property (nonatomic, copy) NSArray<RawShuffleSearchTrack *> *filteredTracks;
@property (nonatomic, copy, nullable) NSString *currentTrackId;
@property (nonatomic, copy, nullable) BOOL (^onSelectTrack)(RawShuffleSearchTrack *track);
@property (nonatomic, copy, nullable) NSArray<RawShuffleSearchTrack *> *(^tracksProvider)(void);
@property (nonatomic, copy, nullable) void (^onRefreshTracks)(void);

@property (nonatomic, strong) UISearchBar *searchBar;
@property (nonatomic, strong) UILabel *countLabel;
@property (nonatomic, strong) UILabel *emptyLabel;
@property (nonatomic, strong) UITableView *tableView;
@end

@implementation RawShuffleSearchViewController

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor colorWithRed:15/255.0 green:23/255.0 blue:42/255.0 alpha:1.0];

    // Top Header Bar
    UIView *header = [[UIView alloc] init];
    header.translatesAutoresizingMaskIntoConstraints = NO;
    header.backgroundColor = [UIColor colorWithRed:11/255.0 green:18/255.0 blue:33/255.0 alpha:1.0];
    [self.view addSubview:header];

    UILabel *titleLbl = [[UILabel alloc] init];
    titleLbl.translatesAutoresizingMaskIntoConstraints = NO;
    titleLbl.text = [NSString stringWithFormat:@"Search %@ Playlist", self.appTag ?: @"RawShuffle"];
    titleLbl.font = [UIFont systemFontOfSize:16.0 weight:UIFontWeightBold];
    titleLbl.textColor = [UIColor colorWithRed:167/255.0 green:243/255.0 blue:208/255.0 alpha:1.0];
    [header addSubview:titleLbl];

    UIButton *closeBtn = [UIButton buttonWithType:UIButtonTypeSystem];
    closeBtn.translatesAutoresizingMaskIntoConstraints = NO;
    [closeBtn setTitle:@"Done" forState:UIControlStateNormal];
    closeBtn.titleLabel.font = [UIFont systemFontOfSize:15.0 weight:UIFontWeightSemibold];
    [closeBtn setTitleColor:[UIColor colorWithRed:52/255.0 green:211/255.0 blue:153/255.0 alpha:1.0] forState:UIControlStateNormal];
    [closeBtn addTarget:self action:@selector(handleClose) forControlEvents:UIControlEventTouchUpInside];
    [header addSubview:closeBtn];

    UIButton *refreshBtn = nil;
    if (self.onRefreshTracks) {
        refreshBtn = [UIButton buttonWithType:UIButtonTypeSystem];
        refreshBtn.translatesAutoresizingMaskIntoConstraints = NO;
        [refreshBtn setTitle:@"↻" forState:UIControlStateNormal];
        refreshBtn.titleLabel.font = [UIFont systemFontOfSize:18.0 weight:UIFontWeightBold];
        [refreshBtn setTitleColor:[UIColor colorWithWhite:0.85 alpha:1.0] forState:UIControlStateNormal];
        [refreshBtn addTarget:self action:@selector(handleRefresh) forControlEvents:UIControlEventTouchUpInside];
        [header addSubview:refreshBtn];
    }

    // Search Bar
    UISearchBar *sb = [[UISearchBar alloc] init];
    sb.translatesAutoresizingMaskIntoConstraints = NO;
    sb.delegate = self;
    sb.searchBarStyle = UISearchBarStyleMinimal;
    sb.placeholder = @"Search title, artist, channel, or #number...";
    sb.barTintColor = [UIColor colorWithRed:15/255.0 green:23/255.0 blue:42/255.0 alpha:1.0];
    sb.tintColor = [UIColor colorWithRed:52/255.0 green:211/255.0 blue:153/255.0 alpha:1.0];
    sb.keyboardAppearance = UIKeyboardAppearanceDark;
    sb.autocorrectionType = UITextAutocorrectionTypeNo;
    sb.autocapitalizationType = UITextAutocapitalizationTypeNone;
    if (@available(iOS 13.0, *)) {
        sb.searchTextField.textColor = UIColor.whiteColor;
        sb.searchTextField.backgroundColor = [UIColor colorWithRed:30/255.0 green:41/255.0 blue:59/255.0 alpha:1.0];
        sb.searchTextField.attributedPlaceholder = [[NSAttributedString alloc]
            initWithString:sb.placeholder
                attributes:@{ NSForegroundColorAttributeName: [UIColor colorWithWhite:0.6 alpha:1.0] }];
    }
    self.searchBar = sb;
    [self.view addSubview:sb];

    // Count bar
    UILabel *cnt = [[UILabel alloc] init];
    cnt.translatesAutoresizingMaskIntoConstraints = NO;
    cnt.font = [UIFont systemFontOfSize:12.0 weight:UIFontWeightMedium];
    cnt.textColor = [UIColor colorWithWhite:0.65 alpha:1.0];
    self.countLabel = cnt;
    [self.view addSubview:cnt];

    // Table View
    UITableView *tv = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    tv.translatesAutoresizingMaskIntoConstraints = NO;
    tv.backgroundColor = [UIColor colorWithRed:15/255.0 green:23/255.0 blue:42/255.0 alpha:1.0];
    tv.separatorColor = [UIColor colorWithWhite:1.0 alpha:0.08];
    tv.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    tv.dataSource = self;
    tv.delegate = self;
    tv.rowHeight = 56.0;
    self.tableView = tv;
    [self.view addSubview:tv];

    // Empty state label
    UILabel *empty = [[UILabel alloc] init];
    empty.translatesAutoresizingMaskIntoConstraints = NO;
    empty.textAlignment = NSTextAlignmentCenter;
    empty.numberOfLines = 0;
    empty.font = [UIFont systemFontOfSize:14.0 weight:UIFontWeightMedium];
    empty.textColor = [UIColor colorWithWhite:0.6 alpha:1.0];
    empty.hidden = YES;
    self.emptyLabel = empty;
    [self.view addSubview:empty];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    NSMutableArray<NSLayoutConstraint *> *constraints = [NSMutableArray arrayWithArray:@[
        [header.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [header.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [header.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [header.heightAnchor constraintEqualToConstant:48.0],

        [titleLbl.leadingAnchor constraintEqualToAnchor:header.leadingAnchor constant:16.0],
        [titleLbl.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],

        [closeBtn.trailingAnchor constraintEqualToAnchor:header.trailingAnchor constant:-16.0],
        [closeBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],

        [sb.topAnchor constraintEqualToAnchor:header.bottomAnchor constant:4.0],
        [sb.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:8.0],
        [sb.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-8.0],

        [cnt.topAnchor constraintEqualToAnchor:sb.bottomAnchor constant:2.0],
        [cnt.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:16.0],
        [cnt.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-16.0],

        [tv.topAnchor constraintEqualToAnchor:cnt.bottomAnchor constant:6.0],
        [tv.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [tv.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [tv.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],

        [empty.centerXAnchor constraintEqualToAnchor:tv.centerXAnchor],
        [empty.centerYAnchor constraintEqualToAnchor:tv.centerYAnchor constant:-30.0],
        [empty.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:28.0],
        [empty.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-28.0]
    ]];

    if (refreshBtn) {
        [constraints addObjectsFromArray:@[
            [refreshBtn.trailingAnchor constraintEqualToAnchor:closeBtn.leadingAnchor constant:-12.0],
            [refreshBtn.centerYAnchor constraintEqualToAnchor:header.centerYAnchor],
            [refreshBtn.widthAnchor constraintEqualToConstant:32.0],
            [titleLbl.trailingAnchor constraintLessThanOrEqualToAnchor:refreshBtn.leadingAnchor constant:-8.0]
        ]];
    } else {
        [constraints addObject:[titleLbl.trailingAnchor constraintLessThanOrEqualToAnchor:closeBtn.leadingAnchor constant:-8.0]];
    }

    [NSLayoutConstraint activateConstraints:constraints];

    [self applyFilter:@""];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (self.allTracks.count > 0) {
        [self.searchBar becomeFirstResponder];
    }
}

- (void)handleClose {
    [self dismissViewControllerAnimated:YES completion:nil];
}

- (void)handleRefresh {
    if (self.onRefreshTracks) {
        self.onRefreshTracks();
    }
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.9 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || !strongSelf.tracksProvider) return;
        strongSelf.allTracks = strongSelf.tracksProvider() ?: @[];
        [strongSelf applyFilter:strongSelf.searchBar.text ?: @""];
    });
}

- (void)applyFilter:(NSString *)rawQuery {
    NSString *q = [rawQuery stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].lowercaseString ?: @"";
    if (q.length == 0) {
        self.filteredTracks = self.allTracks ?: @[];
    } else {
        BOOL numPrefix = [q hasPrefix:@"#"];
        NSString *numStr = numPrefix ? [q substringFromIndex:1] : q;
        NSArray<NSString *> *terms = [q componentsSeparatedByCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
        NSMutableArray<RawShuffleSearchTrack *> *matches = [NSMutableArray array];
        for (RawShuffleSearchTrack *tr in self.allTracks) {
            NSString *posStr = [NSString stringWithFormat:@"%ld", (long)(tr.index + 1)];
            if (numPrefix && numStr.length > 0) {
                if ([posStr hasPrefix:numStr]) {
                    [matches addObject:tr];
                }
                continue;
            }
            NSString *hay = [NSString stringWithFormat:@"#%@ %@ %@ %@",
                             posStr,
                             tr.title.lowercaseString ?: @"",
                             tr.subtitle.lowercaseString ?: @"",
                             tr.identifier.lowercaseString ?: @""];
            BOOL allMatch = YES;
            for (NSString *term in terms) {
                if (!term.length) continue;
                if ([hay rangeOfString:term].location == NSNotFound) {
                    allMatch = NO;
                    break;
                }
            }
            if (allMatch) {
                [matches addObject:tr];
            }
        }
        self.filteredTracks = [matches copy];
    }

    NSUInteger total = self.allTracks.count;
    NSUInteger shown = self.filteredTracks.count;
    if (total == 0) {
        self.countLabel.text = @"0 songs indexed yet";
        self.emptyLabel.text = @"Open and start playing a playlist first so RawShuffle can index its songs.";
        self.emptyLabel.hidden = NO;
    } else if (shown == 0) {
        self.countLabel.text = [NSString stringWithFormat:@"0 of %lu songs match", (unsigned long)total];
        self.emptyLabel.text = @"No matching tracks found.";
        self.emptyLabel.hidden = NO;
    } else {
        self.countLabel.text = (q.length > 0)
            ? [NSString stringWithFormat:@"Showing %lu of %lu songs · Tap any track to play", (unsigned long)shown, (unsigned long)total]
            : [NSString stringWithFormat:@"%lu songs indexed · Tap any track to play", (unsigned long)total];
        self.emptyLabel.hidden = YES;
    }
    [self.tableView reloadData];
}

- (void)searchBar:(UISearchBar *)searchBar textDidChange:(NSString *)searchText {
    [self applyFilter:searchText ?: @""];
}

- (void)searchBarSearchButtonClicked:(UISearchBar *)searchBar {
    [searchBar resignFirstResponder];
    if (self.filteredTracks.count == 1 && self.onSelectTrack) {
        RawShuffleSearchTrack *tr = self.filteredTracks.firstObject;
        if (tr) {
            self.onSelectTrack(tr);
            [self dismissViewControllerAnimated:YES completion:nil];
        }
    }
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return (NSInteger)self.filteredTracks.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    static NSString *const kCellId = @"RawShuffleSearchCell";
    UITableViewCell *cell = [tableView dequeueReusableCellWithIdentifier:kCellId];
    if (!cell) {
        cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:kCellId];
        cell.backgroundColor = [UIColor colorWithRed:15/255.0 green:23/255.0 blue:42/255.0 alpha:1.0];
        UIView *selBg = [[UIView alloc] init];
        selBg.backgroundColor = [UIColor colorWithRed:16/255.0 green:185/255.0 blue:129/255.0 alpha:0.22];
        cell.selectedBackgroundView = selBg;
        cell.textLabel.font = [UIFont systemFontOfSize:14.0 weight:UIFontWeightSemibold];
        cell.textLabel.lineBreakMode = NSLineBreakByTruncatingTail;
        cell.detailTextLabel.font = [UIFont systemFontOfSize:12.0 weight:UIFontWeightRegular];
        cell.detailTextLabel.textColor = [UIColor colorWithWhite:0.65 alpha:1.0];
        cell.detailTextLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    }

    RawShuffleSearchTrack *tr = self.filteredTracks[(NSUInteger)indexPath.row];
    BOOL isCurrent = (self.currentTrackId.length > 0 && [tr.identifier isEqualToString:self.currentTrackId]);

    NSString *displayTitle = tr.title.length > 0 ? tr.title : (tr.identifier.length > 0 ? tr.identifier : @"Untitled Track");
    cell.textLabel.text = [NSString stringWithFormat:@"%@#%ld · %@",
                           isCurrent ? @"▶ " : @"",
                           (long)(tr.index + 1),
                           displayTitle];
    cell.textLabel.textColor = isCurrent
        ? [UIColor colorWithRed:52/255.0 green:211/255.0 blue:153/255.0 alpha:1.0]
        : [UIColor colorWithWhite:0.95 alpha:1.0];

    NSMutableArray<NSString *> *subParts = [NSMutableArray array];
    if (tr.subtitle.length > 0) [subParts addObject:tr.subtitle];
    if (tr.durationText.length > 0) [subParts addObject:tr.durationText];
    cell.detailTextLabel.text = subParts.count > 0 ? [subParts componentsJoinedByString:@" · "] : tr.identifier;

    return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if ((NSUInteger)indexPath.row >= self.filteredTracks.count) return;
    RawShuffleSearchTrack *tr = self.filteredTracks[(NSUInteger)indexPath.row];
    BOOL (^cb)(RawShuffleSearchTrack *) = self.onSelectTrack;
    [self dismissViewControllerAnimated:YES completion:^{
        if (cb) cb(tr);
    }];
}

@end

@interface RawShuffleHUD : NSObject
@property (nonatomic, copy) NSString *appTag;
@property (nonatomic, copy, nullable) NSString *(^diagnosticsBuilder)(void);
@property (nonatomic, copy, nullable) NSString *(^statusLineBuilder)(void);
@property (nonatomic, copy, nullable) BOOL (^onJumpNext)(void);
@property (nonatomic, copy, nullable) BOOL (^onJumpPrev)(void);
@property (nonatomic, copy, nullable) NSArray<RawShuffleSearchTrack *> *(^tracksProvider)(void);
@property (nonatomic, copy, nullable) NSString * _Nullable (^currentTrackIdProvider)(void);
@property (nonatomic, copy, nullable) BOOL (^onSelectTrack)(RawShuffleSearchTrack *track);
@property (nonatomic, copy, nullable) void (^onRefreshTracks)(void);

@property (nonatomic, strong, nullable) UIView *pillContainer;
@property (nonatomic, strong, nullable) UIButton *pillButton;
@property (nonatomic, strong, nullable) UIView *pillDivider;
@property (nonatomic, strong, nullable) UIButton *searchButton;
+ (instancetype)shared;
- (BOOL)isHUDView:(UIView * _Nullable)view;
- (void)installWithAppTag:(NSString *)tag diagnosticsBuilder:(NSString *(^)(void))builder;
- (void)refreshAppearance;
- (void)presentSettingsSheet;
- (void)presentSearchSheet;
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

- (BOOL)isHUDView:(UIView * _Nullable)view {
    if (!view) return NO;
    return (view == self.pillContainer || view == self.pillButton || view == self.searchButton || view == self.pillDivider);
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

    if (!self.pillContainer) {
        UIView *container = [[UIView alloc] initWithFrame:CGRectMake(12.0, 62.0, 156.0, 34.0)];
        container.layer.cornerRadius = 17.0;
        container.layer.borderWidth = 1.2;
        container.layer.shadowColor = UIColor.blackColor.CGColor;
        container.layer.shadowOpacity = 0.45;
        container.layer.shadowRadius = 8.0;
        container.layer.shadowOffset = CGSizeMake(0, 3);
        container.clipsToBounds = NO;

        UIButton *btn = [UIButton buttonWithType:UIButtonTypeCustom];
        btn.titleLabel.font = [UIFont systemFontOfSize:12.0 weight:UIFontWeightSemibold];
        if (@available(iOS 15.0, *)) {
            UIButtonConfiguration *cfg = [UIButtonConfiguration plainButtonConfiguration];
            cfg.contentInsets = NSDirectionalEdgeInsetsMake(6, 11, 6, 9);
            btn.configuration = cfg;
        }
        [btn addTarget:self action:@selector(handlePillTap) forControlEvents:UIControlEventTouchUpInside];

        UILongPressGestureRecognizer *lp = [[UILongPressGestureRecognizer alloc] initWithTarget:self action:@selector(handleLongPress:)];
        lp.minimumPressDuration = 0.5;
        [btn addGestureRecognizer:lp];

        UIView *div = [[UIView alloc] init];
        div.backgroundColor = [UIColor colorWithWhite:1.0 alpha:0.2];

        UIButton *sBtn = [UIButton buttonWithType:UIButtonTypeCustom];
        if (@available(iOS 13.0, *)) {
            UIImageSymbolConfiguration *symCfg = [UIImageSymbolConfiguration configurationWithPointSize:13.0 weight:UIImageSymbolWeightSemibold];
            UIImage *img = [UIImage systemImageNamed:@"magnifyingglass" withConfiguration:symCfg];
            [sBtn setImage:img forState:UIControlStateNormal];
        } else {
            [sBtn setTitle:@"🔍" forState:UIControlStateNormal];
        }
        sBtn.accessibilityLabel = @"Search Playlist";
        [sBtn addTarget:self action:@selector(handleSearchTap) forControlEvents:UIControlEventTouchUpInside];

        [container addSubview:btn];
        [container addSubview:div];
        [container addSubview:sBtn];

        UIPanGestureRecognizer *pan = [[UIPanGestureRecognizer alloc] initWithTarget:self action:@selector(handlePan:)];
        [container addGestureRecognizer:pan];

        self.pillContainer = container;
        self.pillButton = btn;
        self.pillDivider = div;
        self.searchButton = sBtn;
    }

    if (self.pillContainer.superview != win) {
        [win addSubview:self.pillContainer];
        CGFloat x = win.bounds.size.width - 172.0;
        CGFloat y = win.safeAreaInsets.top + 62.0;
        self.pillContainer.frame = CGRectMake(MAX(12.0, x), MAX(54.0, y), 160.0, 34.0);
    }

    [self refreshAppearance];
    [win bringSubviewToFront:self.pillContainer];
}

- (void)refreshAppearance {
    if (!self.pillContainer || !self.pillButton) return;
    RawShuffleSettings *s = [RawShuffleSettings shared];
    self.pillContainer.hidden = !s.showFloatingPill;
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
        cfg.contentInsets = NSDirectionalEdgeInsetsMake(6, 11, 6, 9);
        cfg.titleLineBreakMode = NSLineBreakByClipping;
        cfg.attributedTitle = [[NSAttributedString alloc] initWithString:titleText attributes:attrs];
        self.pillButton.configuration = cfg;
        [self.pillButton setNeedsUpdateConfiguration];
        [self.pillButton updateConfiguration];
    } else {
        [self.pillButton setTitle:titleText forState:UIControlStateNormal];
        [self.pillButton setTitleColor:fgColor forState:UIControlStateNormal];
    }

    self.searchButton.tintColor = fgColor;

    if (s.enabled) {
        self.pillContainer.backgroundColor = [UIColor colorWithRed:6/255.0 green:46/255.0 blue:32/255.0 alpha:0.92];
        self.pillContainer.layer.borderColor = [UIColor colorWithRed:16/255.0 green:185/255.0 blue:129/255.0 alpha:0.85].CGColor;
        self.pillDivider.backgroundColor = [UIColor colorWithRed:16/255.0 green:185/255.0 blue:129/255.0 alpha:0.45];
    } else {
        self.pillContainer.backgroundColor = [UIColor colorWithRed:15/255.0 green:23/255.0 blue:42/255.0 alpha:0.88];
        self.pillContainer.layer.borderColor = [UIColor colorWithWhite:1.0 alpha:0.25].CGColor;
        self.pillDivider.backgroundColor = [UIColor colorWithWhite:1.0 alpha:0.22];
    }

    BOOL showSearch = (self.tracksProvider != nil);
    self.searchButton.hidden = !showSearch;
    self.pillDivider.hidden = !showSearch;

    CGFloat textWidth = ceil([titleText sizeWithAttributes:attrs].width);
    CGSize fitSize = [self.pillButton sizeThatFits:CGSizeMake(260.0, 34.0)];
    CGFloat mainW = MAX(96.0, MAX(fitSize.width + 4.0, textWidth + 24.0));
    CGFloat searchW = showSearch ? 34.0 : 0.0;
    CGFloat totalW = mainW + (showSearch ? (1.0 + searchW) : 0.0);

    CGRect f = self.pillContainer.frame;
    f.size.height = 34.0;
    f.size.width = totalW;
    if (self.pillContainer.superview) {
        CGFloat maxX = MAX(8.0, self.pillContainer.superview.bounds.size.width - f.size.width - 8.0);
        if (f.origin.x > maxX) f.origin.x = maxX;
    }
    self.pillContainer.frame = f;
    self.pillButton.frame = CGRectMake(0, 0, mainW, 34.0);
    if (showSearch) {
        self.pillDivider.frame = CGRectMake(mainW, 7.0, 1.0, 20.0);
        self.searchButton.frame = CGRectMake(mainW + 1.0, 0, searchW, 34.0);
    }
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

- (void)handleSearchTap {
    [self presentSearchSheet];
}

- (void)handleLongPress:(UILongPressGestureRecognizer *)lp {
    if (lp.state != UIGestureRecognizerStateBegan) return;
    RawShuffleSettings *s = [RawShuffleSettings shared];
    s.enabled = !s.enabled;
    [self refreshAppearance];
}

- (void)presentSearchSheet {
    UIViewController *top = [self topViewController];
    if (!top) return;
    if ([top isKindOfClass:[RawShuffleSearchViewController class]]) return;

    RawShuffleSearchViewController *vc = [[RawShuffleSearchViewController alloc] init];
    vc.appTag = self.appTag ?: @"RawShuffle";
    vc.allTracks = self.tracksProvider ? (self.tracksProvider() ?: @[]) : @[];
    vc.currentTrackId = self.currentTrackIdProvider ? self.currentTrackIdProvider() : nil;
    vc.onSelectTrack = self.onSelectTrack;
    vc.tracksProvider = self.tracksProvider;
    vc.onRefreshTracks = self.onRefreshTracks;
    vc.modalPresentationStyle = UIModalPresentationPageSheet;
    if (@available(iOS 15.0, *)) {
        UISheetPresentationController *sheet = vc.sheetPresentationController;
        if (sheet) {
            sheet.detents = @[
                [UISheetPresentationControllerDetent mediumDetent],
                [UISheetPresentationControllerDetent largeDetent]
            ];
            sheet.prefersGrabberVisible = YES;
            sheet.selectedDetentIdentifier = UISheetPresentationControllerDetentIdentifierLarge;
        }
    }
    [top presentViewController:vc animated:YES completion:nil];
}

- (void)presentSettingsSheet {
    UIViewController *top = [self topViewController];
    if (!top) return;

    RawShuffleSettings *s = [RawShuffleSettings shared];
    NSString *appVer = NSBundle.mainBundle.infoDictionary[@"CFBundleShortVersionString"] ?: @"?";
    NSString *extraStatus = self.statusLineBuilder ? self.statusLineBuilder() : @"";
    NSString *msg = [NSString stringWithFormat:@"%@ v%@ · RawShuffle v%s%@\nHooks active: %lu · Random jumps/shuffles: %lu",
                     self.appTag ?: @"RawShuffle",
                     appVer,
                     RS_VERSION,
                     extraStatus.length ? [NSString stringWithFormat:@"\nPlaylist: %@", extraStatus] : @"",
                     (unsigned long)s.hookLog.count,
                     (unsigned long)s.shuffleCount];

    UIAlertController *sheet = [UIAlertController alertControllerWithTitle:@"RawShuffle (LiveContainer Dylib)"
                                                                   message:msg
                                                            preferredStyle:UIAlertControllerStyleActionSheet];

    if (self.tracksProvider) {
        [sheet addAction:[UIAlertAction actionWithTitle:@"🔍 Search Loaded Playlist"
                                                  style:UIAlertActionStyleDefault
                                                handler:^(__unused UIAlertAction *a) {
            [self presentSearchSheet];
        }]];
    }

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

    [sheet addAction:[UIAlertAction actionWithTitle:@"Check for Updates"
                                              style:UIAlertActionStyleDefault
                                            handler:^(__unused UIAlertAction *a) {
        [self checkForUpdates];
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"Hide Floating Pill (Re-appears on Relaunch)"
                                              style:UIAlertActionStyleDestructive
                                            handler:^(__unused UIAlertAction *a) {
        self.pillContainer.hidden = YES;
    }]];

    [sheet addAction:[UIAlertAction actionWithTitle:@"Close" style:UIAlertActionStyleCancel handler:nil]];

    if (sheet.popoverPresentationController && self.pillContainer) {
        sheet.popoverPresentationController.sourceView = self.pillContainer;
        sheet.popoverPresentationController.sourceRect = self.pillContainer.bounds;
    }

    [top presentViewController:sheet animated:YES completion:nil];
}

- (void)showUpdateMessage:(NSString *)message title:(NSString *)title actionTitle:(NSString * _Nullable)actionTitle action:(void (^ _Nullable)(void))action {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title message:message preferredStyle:UIAlertControllerStyleAlert];
    if (actionTitle && action) {
        [alert addAction:[UIAlertAction actionWithTitle:actionTitle style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *a) { action(); }]];
    }
    [alert addAction:[UIAlertAction actionWithTitle:(action ? @"Not Now" : @"OK") style:UIAlertActionStyleCancel handler:nil]];
    [[self topViewController] presentViewController:alert animated:YES completion:nil];
}

// Shows a button-less progress alert while work runs. work must call done exactly once, from any thread.
- (void)runUpdateStep:(NSString *)title work:(void (^)(void (^done)(void (^next)(void))))work {
    UIAlertController *busy = [UIAlertController alertControllerWithTitle:title message:nil preferredStyle:UIAlertControllerStyleAlert];
    UIViewController *top = [self topViewController];
    if (!top) return;
    [top presentViewController:busy animated:YES completion:^{
        work(^(void (^next)(void)) {
            dispatch_async(dispatch_get_main_queue(), ^{
                [busy dismissViewControllerAnimated:YES completion:next];
            });
        });
    }];
}

- (void)checkForUpdates {
    NSString *assetName = [self.appTag isEqualToString:@"Spotify"] ? @"RawShuffleSpotify.dylib" : @"RawShuffleYT.dylib";
    NSString *installed = @RS_VERSION;
    NSString *path = rs_update_own_path();
    if (!path) {
        [self showUpdateMessage:@"RawShuffle could not find its own file, so it can't update itself here." title:@"Update Unavailable" actionTitle:nil action:nil];
        return;
    }

    [self runUpdateStep:@"Checking for Updates…" work:^(void (^done)(void (^)(void))) {
        rs_update_fetch_latest([NSURL URLWithString:RS_UPDATE_MANIFEST_URL], assetName, ^(RawShuffleUpdate * _Nullable update, NSError * _Nullable error) {
            done(^{
                if (!update) {
                    [self showUpdateMessage:error.localizedDescription ?: @"Unknown error." title:@"Update Check Failed" actionTitle:nil action:nil];
                } else if (rs_update_is_newer(update.version, installed)) {
                    [self showUpdateMessage:[NSString stringWithFormat:@"You have v%@. Install v%@?", installed, update.version]
                                      title:@"Update Available"
                                actionTitle:@"Install"
                                     action:^{ [self installUpdate:update atPath:path]; }];
                } else if ([update.version isEqualToString:installed]) {
                    [self showUpdateMessage:[NSString stringWithFormat:@"v%@ is the latest version.", installed]
                                      title:@"Up to Date"
                                actionTitle:@"Reinstall"
                                     action:^{ [self installUpdate:update atPath:path]; }];
                } else {
                    [self showUpdateMessage:[NSString stringWithFormat:@"You have v%@, which is newer than the latest release (v%@).", installed, update.version]
                                      title:@"Up to Date" actionTitle:nil action:nil];
                }
            });
        });
    }];
}

- (void)installUpdate:(RawShuffleUpdate *)update atPath:(NSString *)path {
    [self runUpdateStep:@"Installing…" work:^(void (^done)(void (^)(void))) {
        rs_update_install(update, path, ^(NSError * _Nullable error) {
            done(^{
                if (error) {
                    [self showUpdateMessage:error.localizedDescription title:@"Update Failed" actionTitle:nil action:nil];
                } else {
                    [self showUpdateMessage:[NSString stringWithFormat:@"v%@ is installed. Fully close this app, open LiveContainer itself, then tap this app in its list so the update gets signed. A Home Screen shortcut skips signing, so don't use one for this first launch.", update.version]
                                      title:@"Restart to Finish" actionTitle:nil action:nil];
                }
            });
        });
    }];
}

@end

NS_ASSUME_NONNULL_END
