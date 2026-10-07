#!/usr/bin/perl
use strict;
use warnings;

my $seconds = shift @ARGV;
die "Usage: with-timeout.pl SECONDS COMMAND [ARGS...]\n"
    unless defined $seconds && $seconds =~ /^\d+$/ && $seconds > 0 && @ARGV;
my $pid = fork();
die "Could not start command: $!\n" unless defined $pid;
if ($pid == 0) {
    exec { $ARGV[0] } @ARGV;
    die "Could not execute command: $!\n";
}
$SIG{ALRM} = sub {
    kill 'KILL', $pid;
    waitpid($pid, 0);
    print STDERR "Command timed out after $seconds seconds.\n";
    exit 124;
};
alarm $seconds;
waitpid($pid, 0);
my $status = $?;
alarm 0;
exit (($status & 127) ? 128 + ($status & 127) : $status >> 8);
